/*
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import Foundation
@testable import ShiftingRemote
@testable import ShiftingSync

/// One side of a connection, whose other side is an `AccountServer`.
final class Pipe: ServerSocket, @unchecked Sendable {
  private let lock = NSLock()
  private var waiting: (@Sendable (Result<String, any Error>) -> Void)?
  private var queued: [Result<String, any Error>] = []
  private var written: [ServerFrame] = []
  private var isClosed = false
  private var code: Int?

  var closeCode: Int? {
    lock.withLock { code }
  }

  var serverKey: String? {
    nil
  }

  /// Nothing waits to be read; whoever hung up reads no more.
  var isRead: Bool {
    lock.withLock { queued.isEmpty || isClosed }
  }

  func send(_ text: String, completion: @escaping @Sendable ((any Error)?) -> Void) {
    let frame = try? JSONDecoder().decode(ServerFrame.self, from: Data(text.utf8))
    lock.withLock { frame.map { written.append($0) } }
    completion(nil)
  }

  func receive(_ completion: @escaping @Sendable (Result<String, any Error>) -> Void) {
    let ready: Result<String, any Error>? = lock.withLock {
      if queued.isEmpty {
        waiting = completion
        return nil
      }
      return queued.removeFirst()
    }
    ready.map(completion)
  }

  func ping(_ completion: @escaping @Sendable ((any Error)?) -> Void) {
    completion(nil)
  }

  func close() {
    lock.withLock { isClosed = true }
  }

  func take() -> [ServerFrame] {
    lock.withLock {
      defer { written = [] }
      return written
    }
  }

  func deliver(_ frame: ServerFrame) {
    push(Result { try String(decoding: JSONEncoder().encode(frame), as: UTF8.self) })
  }

  func end(_ code: Int) {
    lock.withLock { self.code = code }
    push(.failure(URLError(.networkConnectionLost)))
  }

  private func push(_ result: Result<String, any Error>) {
    let receiver: (@Sendable (Result<String, any Error>) -> Void)? = lock.withLock {
      guard let receiver = waiting else {
        queued.append(result)
        return nil
      }
      waiting = nil
      return receiver
    }
    receiver?(result)
  }
}

private final class Newest: @unchecked Sendable {
  var pipe: Pipe?
  var chats = 0
}

/// One of a person's devices, or of whoever isn't.
final class TestDevice {
  let name: String
  let kind: ServerAccount.Device.Kind
  let identity: DeviceIdentity
  let sealing = SealingKeyPair(key: .init(), createdAt: .now)
  /// On a phone: this server isn't the one that has its memo, and it's paired with these Macs on others.
  var isBeside = false
  var elsewhere: [ServerLink.Peer] = []
  var memo = MemoKeeper()
  var link: ServerLink?
  /// The Macs it's paired with, or its phones, and when; and how far ahead its clock was then.
  var paired: [UUID: Int64] = [:]
  var clock: Int64 = 0
  /// Its app hasn't said yet which those are, as while iCloud hasn't answered.
  var isUnsure = false
  /// On a phone: iCloud hasn't said yet which one is the account's first device.
  var isRootLate = false
  fileprivate(set) var isOn = false
  fileprivate(set) var root: ServerLink.Root?
  fileprivate var join: ServerLink.Join?
  fileprivate var asked: [ServerLink.Comparing] = []
  private let newest = Newest()

  init(_ name: String, kind: ServerAccount.Device.Kind = .mac, identity: DeviceIdentity = DeviceIdentity()) {
    self.name = name
    self.kind = kind
    self.identity = identity
  }

  var id: UUID {
    identity.id
  }

  var isPhone: Bool {
    kind == .phone
  }

  var key: Data {
    (try? identity.publicIdentity.publicKey) ?? Data()
  }

  var ring: MemoRing {
    memo.ring
  }

  var pipe: Pipe? {
    newest.pipe
  }

  /// How often its window was told to look at chat again.
  var chats: Int {
    _ = link?.currentState
    return newest.chats
  }

  /// As a change lets it in.
  func device(key other: Data? = nil) -> AccountChange.Device {
    .init(id: id, name: name, publicKey: other ?? key, kind: kind)
  }

  fileprivate func start() {
    if link == nil {
      link = ServerLink(host: "test.example", name: name, kind: kind, identity: identity, isMac: !isPhone, sealing: [sealing], join: join, asked: asked, root: root, chat: true,
                        memo: isBeside ? nil : memo, pingInterval: 1e7, socket: { [newest] _, _ in
                          let pipe = Pipe()
                          newest.pipe = pipe
                          return pipe
                        }, onChat: { [newest] in newest.chats += 1 })
    }
    link?.start()
  }

  /// It quit: only what it keeps is left.
  fileprivate func quit() {
    root = link?.currentRoot ?? root
    join = link?.currentJoin
    asked = link?.currentAsked ?? asked
    link?.stop()
    _ = link?.currentState
    link = nil
    isOn = false
  }
}

/// A server with one person's account that does what the real one does, and the devices on it. A test can have it lie.
final class AccountServer {
  final class Connection {
    let device: TestDevice
    let pipe: Pipe
    let nonce = ApprovalStep.nonce()
    var isIn = false
    /// The phones that it said it isn't paired with any more: only one of these comes back by it after a removal.
    var unpaired: Set<UUID> = []
    /// The account as it last heard it.
    var heard: ServerAccount?

    init(_ device: TestDevice, _ pipe: Pipe) {
      self.device = device
      self.pipe = pipe
    }
  }

  private struct Computer {
    let device: TestDevice
    let entry: SignedPayload?
  }

  private(set) var devices: [TestDevice] = []
  private(set) var connections: [UUID: Connection] = [:]
  private(set) var rootID: UUID?
  /// The account's book as its first device began it.
  private(set) var first: AccountBook?
  private var computers: [Computer] = []
  /// Which Mac noted which phone.
  private var notes: [(mac: UUID, phone: UUID, signed: SignedPayload)] = []
  private var removed: [(id: UUID, at: Int64, by: UUID?)] = []
  private var asking: [TestDevice] = []
  private var keys: [UUID: SignedPayload] = [:]
  private var mail: [UUID: [ServerFrame.Envelope]] = [:]
  private var hasChanged = false
  /// A book's changes in order, from the first that this server took.
  struct Kept {
    var first: Int
    var changes: [SignedChange] = []

    var last: Int {
      first + changes.count - 1
    }

    /// The last one by which somebody went, as far as a server reads any.
    var lastGoing: Int {
      changes.lastIndex { (try? PairingCodec.decode(AccountChange.self, from: $0.payload)).map { $0.takenOff != nil || $0.unpaired != nil } ?? false }.map { first + $0 } ?? 0
    }
  }

  var books: [UUID: Kept] = [:]
  let accountID = UUID()
  /// Whoever has it take a device off is an admin of another account.
  var isByAdmin = false
  /// The phones that one of its Macs noted, each by its key and that Mac. Nobody comes by its ID with another key, and one that isn't in any more hears
  /// its account's book until somebody was taken off last.
  private var known: [UUID: (key: Data, mac: UUID)] = [:]
  /// Every message that it passed on, which whoever runs it could pass on again.
  private(set) var passed: [ServerFrame.Envelope] = []
  var features = ["book", "chat"]
  /// What it says to a device instead of this.
  var says: (TestDevice, ServerFrame) -> [ServerFrame] = { [$1] }
  /// Which words of whose don't reach it.
  var isDeaf: (TestDevice, ServerFrame) -> Bool = { _, _ in false }
  /// Those that it lists though they're out.
  var shows: [TestDevice] = []
  /// Phones that another account has once they aren't in this one, each by the note of a Mac there.
  var elsewhere: [UUID: SignedPayload] = [:]
  /// The devices still had something to say to each other after hundreds of rounds.
  private(set) var isRestless = false
  /// How many messages it passed on.
  private(set) var envelopes = 0
  /// Whoever isn't the person, by the ID of each device they have, and every key of the memo that they got to read.
  var thieves: [UUID: TestDevice] = [:]
  var read: Set<Data> = []

  // MARK: The devices

  /// The account's first device.
  func begin(_ device: TestDevice) {
    devices.append(device)
    device.join = .code(code: "ABCD-EFGH-JKLM-NPQR", name: device.name)
    turnOn(device)
    first = device.ring.book
  }

  /// A device asks to join, the two compare digits, and the other one lets it in: `before` and `after` that one's person said so.
  @discardableResult func letIn(_ device: TestDevice, by other: TestDevice, before: () -> Void = {}, after: () -> Void = {}) -> Bool {
    if !devices.contains(where: { $0 === device }) {
      devices.append(device)
    }
    turnOff(device)
    (device.root, device.join, device.asked) = (nil, .ask(email: "jane@example.com", name: device.name, again: true), [])
    turnOn(device)
    guard let link = other.link, link.compare(device.id) else { return false }
    settle()
    guard let digits = link.compared(device.id)?.digits, device.link?.confirm(digits: digits) == true else { return false }
    settle()
    before()
    guard link.approve(device.id, digits: digits) else { return false }
    after()
    settle()
    return isComputer(device.id)
  }

  func pair(_ mac: TestDevice, _ phone: TestDevice) {
    if !devices.contains(where: { $0 === phone }) {
      devices.append(phone)
    }
    // After whatever was before.
    usleep(2000)
    let now = Self.milliseconds()
    (mac.paired[phone.id], phone.paired[mac.id]) = (now, now)
    turnOff(phone)
    trust(mac)
    settle()
    turnOn(phone)
  }

  func unpair(_ mac: TestDevice, _ phone: TestDevice) {
    (mac.paired[phone.id], phone.paired[mac.id]) = (nil, nil)
    [mac, phone].forEach(trust)
    settle()
  }

  @discardableResult func takeOff(_ device: TestDevice, by other: TestDevice, also: [UUID] = []) -> Bool {
    usleep(2000)
    let isDone = other.link?.decide(device.id, .remove, also: also) == true
    settle()
    return isDone
  }

  func leave(_ device: TestDevice) {
    device.link?.leave()
    _ = device.link?.currentState
    settle()
    device.quit()
    (device.root, device.join) = (nil, nil)
    connections[device.id] = nil
    settle()
  }

  func turnOn(_ device: TestDevice) {
    guard !device.isOn else { return }
    if device.isPhone, !device.isRootLate {
      // The address of the Mac it was paired with last, but of none that it knows is out.
      let macs = device.paired.sorted { $0.value > $1.value }.map(\.key).filter { !device.ring.ended.contains($0) }
      device.root = macs.lazy.compactMap { id in self.devices.first { $0.id == id }.flatMap { $0.link?.currentRoot ?? $0.root } }.first
    }
    device.start()
    trust(device)
    device.isOn = true
    settle()
  }

  func turnOff(_ device: TestDevice) {
    guard device.isOn || device.link != nil else { return }
    device.quit()
    connections[device.id] = nil
    settle()
  }

  func restart(_ device: TestDevice) throws {
    turnOff(device)
    device.memo = try MemoKeeper(JSONDecoder().decode(MemoRing.self, from: JSONEncoder().encode(device.ring)))
    turnOn(device)
  }

  /// A thief has it: its own app says nothing more, and what they sign with it comes as from that device.
  func steal(_ device: TestDevice) {
    read.formUnion(device.ring.keys.map(\.key))
    thieves[device.id] = device
    turnOff(device)
    let connection = Connection(device, Pipe())
    connection.isIn = true
    connections[device.id] = connection
  }

  func hear(_ frame: ServerFrame, from thief: TestDevice) {
    connections[thief.id].map { handle(frame, $0) }
    settle()
  }

  /// A message that a thief's device seals for another, which the server passes on.
  func tell(_ device: TestDevice, _ word: MemoKeys, by thief: TestDevice) throws {
    let id = UUID()
    let sealed = try Sealing.seal(LinkMessage.memoKeys(word.signed(by: thief.identity)).encoded(), to: device.sealing.key.publicKey,
                                  info: Sealing.envelopeInfo(from: thief.id, to: device.id, id: id))
    connections[device.id]?.pipe.deliver(.envelope(.init(id: id, from: thief.id, to: device.id, expiresAt: Int64.max, wake: .none, sealed: sealed)))
    settle()
  }

  /// Those that are on hear once more what the server lists.
  func tellAll() {
    connections.values.forEach { $0.heard = nil }
    hasChanged = true
    settle()
  }

  /// A device asks to join, and its person starts the account over with it alone: `before` that, somebody does something else.
  func startOver(_ device: TestDevice, before: () -> Void = {}) async {
    if !devices.contains(where: { $0 === device }) {
      devices.append(device)
    }
    device.join = .ask(email: "jane@example.com", name: device.name, again: true)
    turnOn(device)
    before()
    settle()
    let link = device.link
    let started = Task { await link?.startOver() }
    for _ in 0 ..< 200 where !isComputer(device.id) {
      try? await Task.sleep(for: .milliseconds(5))
      settle()
    }
    _ = await started.value
    settle()
  }

  func turnAllOn() {
    tellAll()
    for device in devices where isComputer(device.id) || device.isPhone && !device.paired.isEmpty {
      turnOn(device)
    }
  }

  func isComputer(_ id: UUID) -> Bool {
    computers.contains { $0.device.id == id }
  }

  /// It's on, and the server let it in.
  func isIn(_ device: TestDevice) -> Bool {
    connections[device.id]?.isIn == true
  }

  func lists(_ id: UUID) -> Bool {
    isComputer(id) || notes.contains { $0.phone == id }
  }

  func trust(_ device: TestDevice) {
    guard !device.isUnsure else { return }
    let peers: [ServerLink.Peer] = device.paired.compactMap { id, at in
      // A pairing's grant stays the same for as long as it lasts.
      let grant = UUID(uuidString: String(format: "00000000-0000-4000-8000-%012llx", at)) ?? UUID()
      return devices.first { $0.id == id }.map { .init(id: id, name: $0.name, publicKey: $0.key, grants: [grant], expiresAt: Int64.max) }
    }
    device.link?.trust(peers, paired: peers + device.elsewhere)
  }

  // MARK: The server

  private var account: ServerAccount {
    var all = computers.map { ServerAccount.Device(deviceID: $0.device.id, name: $0.device.name, kind: $0.device.kind, joinedAt: 1) }
    for note in notes where !all.contains(where: { $0.deviceID == note.phone }) {
      all.append(.init(deviceID: note.phone, name: "iPhone", kind: .phone, joinedAt: 1))
    }
    all += shows.map { .init(deviceID: $0.id, name: $0.name, kind: $0.kind, joinedAt: 1) }
    return ServerAccount(email: "jane@example.com", admin: false, rootID: rootID ?? UUID(), waiting: asking.map {
      .init(deviceID: $0.id, name: $0.name, kind: $0.kind, publicKey: $0.key, askedAt: 1, expiresAt: Int64.max)
    }, devices: all, entries: computers.compactMap(\.entry) + notes.map(\.signed), removed: removed.map(\.id), removedAt: removed.map(\.at), id: accountID, removedBy: removed.map(\.by))
  }

  private func say(_ frame: ServerFrame, to connection: Connection) {
    says(connection.device, frame).forEach(connection.pipe.deliver)
  }

  private func admit(_ connection: Connection) {
    connection.isIn = true
    let peers = account.devices.map(\.deviceID).filter { $0 != connection.device.id }
    say(.welcome(protocolVersion: 1, features: features, run: UUID(), keys: peers.compactMap { keys[$0] },
                 peers: peers.map { .init(deviceID: $0, state: connections[$0]?.isIn == true ? .connected : .away, since: 1) }, admin: false), to: connection)
    let current = account
    connection.heard = current
    say(.account(current), to: connection)
    mail[connection.device.id]?.forEach { say(.envelope($0), to: connection) }
    say(.caughtUp, to: connection)
    for other in peers.compactMap({ connections[$0] }) where other.isIn {
      say(.presence(.init(deviceID: connection.device.id, state: .connected, since: 1)), to: other)
    }
    hasChanged = true
  }

  private func handle(_ frame: ServerFrame, _ connection: Connection) {
    let device = connection.device
    switch frame {
    case .hello where lists(device.id): admit(connection)
    case let .hello(signed):
      let other = elsewhere[device.id]
      if other != nil {
        say(.welcome(protocolVersion: 1, features: features, run: UUID(), keys: [], peers: [], admin: false), to: connection)
      }
      if let phone = known[device.id], let home = (try? ServerHello.open(signed, publicKey: phone.key))?.home, home.account == accountID, let kept = books[home.book],
         kept.lastGoing > home.number
      {
        let next = kept.first > home.number + 1 ? [] : Array(kept.changes.dropFirst(home.number + 1 - kept.first).prefix(min(50, kept.lastGoing - home.number)))
        say(.changes(book: home.book, after: home.number, last: next.isEmpty ? kept.lastGoing : home.number + next.count, changes: next), to: connection)
      }
      guard let other else { return drop(connection, 4403) }
      say(.account(ServerAccount(email: "sam@example.com", admin: false, rootID: UUID(), waiting: [], devices: [.init(deviceID: device.id, name: "iPhone", kind: .phone, joinedAt: 1)],
                                 entries: [other], removed: [], id: UUID())), to: connection)
    case .join:
      (rootID, computers) = (device.id, [Computer(device: device, entry: nil)])
      admit(connection)
    case .ask where isComputer(device.id): admit(connection)
    case .ask:
      asking = asking.filter { $0 !== device } + [device]
      say(.request(.init(state: .waiting, expiresAt: Int64.max, devices: computers.map(\.device.name))), to: connection)
      hasChanged = true
    case let .exchange(to, document):
      if let other = connections[to] {
        say(.exchange(deviceID: device.id, document: document), to: other)
      }
    case .startOver where asking.contains(where: { $0 === device }):
      let old = computers.map(\.device)
      (rootID, computers, notes, mail) = (device.id, [Computer(device: device, entry: nil)], [], [:])
      asking.removeAll { $0 === device }
      old.compactMap { connections[$0.id] }.forEach { drop($0, 4403) }
      admit(connection)
    case _ where !connection.isIn: break
    case let .decide(id, .approve, entry):
      guard let other = asking.first(where: { $0.id == id }) else { break }
      asking.removeAll { $0 === other }
      removed.removeAll { $0.id == id }
      computers.append(Computer(device: other, entry: entry))
      connections[id].map(admit)
    case let .decide(id, .remove, _):
      guard id != device.id, lists(id) else { break }
      removed.append((id, Self.milliseconds(), isByAdmin ? nil : device.id))
      forget(id)
      connections[id].map { drop($0, 4403) }
    case .leave:
      forget(device.id)
      connections[device.id] = nil
    case let .change(book, number, signed):
      var kept = books[book] ?? Kept(first: number)
      guard number == kept.last + 1 else { break }
      kept.changes.append(signed)
      books[book] = kept
      connections.values.filter(\.isIn).forEach { say(.change(book: book, number: number, change: signed), to: $0) }
    case let .changesAsked(book, after):
      let kept = books[book] ?? Kept(first: 1)
      let next = kept.first <= after + 1 ? kept.changes.dropFirst(after + 1 - kept.first).prefix(50) : []
      say(.changes(book: book, after: after, last: kept.changes.isEmpty ? 0 : kept.last, changes: Array(next)), to: connection)
    case let .member(signed):
      guard let note = try? ServerMember.open(signed, macPublicKey: device.key), connection.unpaired.contains(note.phoneID) || !removed.contains(where: { $0.id == note.phoneID }),
            known[note.phoneID].map({ $0.key == note.phonePublicKey || !isComputer($0.mac) }) ?? true else { break }
      if known[note.phoneID].map({ !isComputer($0.mac) }) ?? true {
        known[note.phoneID] = (note.phonePublicKey, device.id)
      }
      removed.removeAll { $0.id == note.phoneID }
      notes.removeAll { $0.mac == device.id && $0.phone == note.phoneID }
      notes.append((device.id, note.phoneID, signed))
      hasChanged = true
    case let .revoke(phone):
      connection.unpaired.insert(phone)
      notes.removeAll { $0.mac == device.id && $0.phone == phone }
      hasChanged = true
    case let .key(signed):
      keys[device.id] = signed
      connections.values.filter { $0.isIn && $0 !== connection }.forEach { say(.key(signed), to: $0) }
    case let .envelope(envelope):
      envelopes += 1
      passed.append(envelope)
      if let thief = thieves[envelope.to] {
        read.formUnion(memoKeys(envelope, for: thief))
      }
      say(.taken(id: envelope.id), to: connection)
      guard lists(envelope.to) else { break }
      mail[envelope.to] = (mail[envelope.to] ?? []).filter { $0.from != device.id || $0.collapse != envelope.collapse } + [envelope]
      if let other = connections[envelope.to], other.isIn {
        say(.envelope(envelope), to: other)
      }
    case let .received(id):
      guard let envelope = mail[device.id]?.first(where: { $0.id == id }) else { break }
      mail[device.id]?.removeAll { $0.id == id }
      connections[envelope.from].map { say(.delivered(id: id), to: $0) }
    default: break
    }
  }

  private func forget(_ id: UUID) {
    computers.removeAll { $0.device.id == id }
    notes.removeAll { $0.mac == id || $0.phone == id }
    (keys[id], mail[id]) = (nil, nil)
    hasChanged = true
  }

  private func drop(_ connection: Connection, _ code: Int) {
    connections[connection.device.id] = nil
    connection.pipe.end(code)
    connection.device.quit()
    hasChanged = true
  }

  private func memoKeys(_ envelope: ServerFrame.Envelope, for device: TestDevice) -> [Data] {
    let info = Sealing.envelopeInfo(from: envelope.from, to: envelope.to, id: envelope.id)
    guard let payload = try? Sealing.open(envelope.sealed, with: device.sealing.key, info: info), case let .memoKeys(signed) = try? LinkMessage.decode(payload),
          let word = try? JSONDecoder().decode(MemoKeys.self, from: signed.payload) else { return [] }
    return (word.keys ?? []).map(\.key)
  }

  /// Until nobody has anything left to say.
  func settle() {
    var quiet = 0
    for _ in 0 ..< 500 where quiet < 2 {
      var isBusy = false
      for device in devices {
        guard let link = device.link else { continue }
        _ = link.currentState
        guard let pipe = device.pipe else { continue }
        if device.isOn, connections[device.id]?.pipe !== pipe {
          let connection = Connection(device, pipe)
          connections[device.id] = connection
          pipe.deliver(.challenge(nonce: connection.nonce))
          isBusy = true
        }
        for frame in pipe.take() where !isDeaf(device, frame) {
          isBusy = true
          connections[device.id].map { handle(frame, $0) }
        }
        isBusy = isBusy || device.isOn && !pipe.isRead
      }
      if endPairings() || hasChanged && !isBusy {
        isBusy = true
      }
      if hasChanged, quiet == 0 {
        hasChanged = false
        for connection in connections.values where connection.isIn {
          if lists(connection.device.id) || thieves[connection.device.id] != nil {
            // Only what's new to it.
            let current = account
            if connection.heard != current {
              connection.heard = current
              say(.account(current), to: connection)
            }
          } else {
            drop(connection, 4403)
          }
        }
      }
      quiet = isBusy ? 0 : quiet + 1
    }
    isRestless = isRestless || quiet < 2
  }

  /// What the Mac's app does with a phone that was taken off.
  private func endPairings() -> Bool {
    var isBusy = false
    for mac in devices where mac.isOn && mac.kind == .mac {
      for phone in mac.link?.removedPhones ?? [] {
        if let removedAt = phone.removedAt {
          isBusy = (mac.paired[phone.phoneID] ?? 0) + mac.clock > removedAt && mac.link?.readmit(phone.phoneID) == true || isBusy
        } else if let other = devices.first(where: { $0.id == phone.phoneID }) {
          (mac.paired[other.id], other.paired[mac.id]) = (nil, nil)
          [mac, other].forEach(trust)
          isBusy = true
        }
      }
    }
    return isBusy
  }

  private static func milliseconds() -> Int64 {
    Int64(Date.now.timeIntervalSince1970 * 1000)
  }

  // MARK: What's wrong

  func name(_ id: UUID) -> String {
    (devices + thieves.values).first { $0.id == id }?.name ?? "someone"
  }

  /// Which devices don't count each other, or can't open what another one seals. Nothing, once an honest server told everyone everything.
  func faults() -> [String] {
    var faults: [String] = []
    let on = devices.filter { $0.isOn && lists($0.id) && $0.kind != .host }
    for one in on {
      let ring = one.ring
      let known = ring.book?.members.map(\.id) ?? []
      faults += known.filter { !lists($0) }.map { "\(one.name) counts \(name($0))" }
      if !ring.steps.isEmpty {
        faults.append("\(one.name) still wants \(ring.steps.count)")
      }
      for other in on where other !== one && !(other.isPhone && one.isPhone) {
        if !ring.lets(other.id) || ring.disagrees(other.id) {
          faults.append("\(one.name) doesn't count \(other.name)")
        }
        if let seals = other.ring.seals, !ring.keys.contains(where: { $0.key == seals }) {
          faults.append("\(one.name) can't open what \(other.name) seals")
        }
      }
      for gone in devices where !lists(gone.id) && gone.ring.keys.contains(where: { $0.key == ring.seals }) {
        faults.append("\(gone.name) is out and opens what \(one.name) seals")
      }
    }
    return faults
  }
}

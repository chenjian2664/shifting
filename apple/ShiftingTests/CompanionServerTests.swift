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
import CryptoKit
import Foundation
import os
@testable import Shifting
import ShiftingRemote
import ShiftingSync
import Testing

/// The server's side of the phone's connection, scripted by the test.
final class ScriptedServer: ServerSocket, @unchecked Sendable {
  private let lock = NSLock()
  private var waiting: (@Sendable (Result<String, any Error>) -> Void)?
  private var queued: [Result<String, any Error>] = []
  private var written: [String] = []
  private var code: Int?

  var sent: [ServerFrame] {
    lines.compactMap { try? JSONDecoder().decode(ServerFrame.self, from: Data($0.utf8)) }
  }

  /// Every frame as the phone wrote it, chat's too.
  var lines: [String] {
    lock.withLock { written }
  }

  var closeCode: Int? {
    lock.withLock { code }
  }

  var serverKey: String? {
    nil
  }

  func send(_ text: String, completion: @escaping @Sendable ((any Error)?) -> Void) {
    lock.withLock { written.append(text) }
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

  func close() {}

  func deliver(_ frame: ServerFrame) throws {
    try deliver(String(decoding: JSONEncoder().encode(frame), as: UTF8.self))
  }

  func deliver(_ text: String) {
    push(.success(text))
  }

  /// It closes the connection.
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

final class Servers: @unchecked Sendable {
  private let lock = NSLock()
  private var made: [ScriptedServer] = []

  var all: [ScriptedServer] {
    lock.withLock { made }
  }

  func make() -> any ServerSocket {
    let server = ScriptedServer()
    lock.withLock { made.append(server) }
    return server
  }
}

@MainActor
func eventually(_ condition: () -> Bool) async throws {
  let met = await waitUntil { condition() }
  #expect(met)
}

/// An account as an iPhone hears of it: with the note by which its Mac lets it in, without which it wouldn't stay.
func account(of phone: DeviceIdentity, from mac: DeviceIdentity, github: GitHubUser? = nil, id: UUID? = nil) throws -> ServerAccount {
  let now = Int64(Date.now.timeIntervalSince1970 * 1000)
  let note = try ServerMember(macID: mac.id, phoneID: phone.id, phoneName: "Test iPhone", phonePublicKey: phone.publicIdentity.publicKey, issuedAt: now, expiresAt: now + 86_400_000).signed(by: mac)
  return ServerAccount(email: "jane@example.com", github: github, admin: false, rootID: mac.id, waiting: [], devices: [], entries: [note], removed: [], id: id)
}

@MainActor
struct CompanionServerTests {
  @Test func aRequestGoesThroughTheMacsServerAndFallsBackAtOnceWhenTheMacSleeps() async throws {
    let mac = DeviceIdentity()
    let phone = DeviceIdentity()
    let macSealing = P256.KeyAgreement.PrivateKey()
    let phoneSealing = SealingKeyPair(key: .init(), createdAt: .now)
    let now = Int64(Date.now.timeIntervalSince1970 * 1000)
    let grant = try PairingGrant(grantID: UUID(), claimID: UUID(), macID: mac.id, accountScope: String(repeating: "a", count: 64), macName: "Test Mac",
                                 macPublicKey: mac.publicIdentity.publicKey, phoneID: phone.id, phoneName: "Test iPhone",
                                 phonePublicKey: phone.publicIdentity.publicKey, issuedAt: now - 1000, expiresAt: now + 86_400_000, revision: 1, status: .active)
    let servers = Servers()
    let companion = CompanionServer(socket: { _, _ in servers.make() })
    var presence: [UUID: ServerFrame.Presence] = [:]
    companion.onPresence = { presence = $0 }
    let address = ServerAddress(macID: mac.id, host: "shifting.example.com", pin: nil, issuedAt: now, expiresAt: now + 86_400_000)
    companion.start([mac.id: address], grants: [grant], phone: phone, sealing: [phoneSealing])
    #expect(companion.connected == ["shifting.example.com": false])
    try await eventually { servers.all.count == 1 }
    let server = servers.all[0]
    try server.deliver(.challenge(nonce: Data(repeating: 7, count: 32)))
    let note = try SealingKey(deviceID: mac.id, key: macSealing.publicKey.derRepresentation, issuedAt: now, expiresAt: now + 86_400_000).signed(by: mac)
    let connected = ServerFrame.Presence(deviceID: mac.id, state: .connected, since: now)
    try server.deliver(.welcome(protocolVersion: 1, features: [], run: UUID(), keys: [note], peers: [connected], admin: false))
    try await eventually { companion.reachableMacs == [mac.id] && companion.connected == ["shifting.example.com": true] }
    #expect(presence == [mac.id: connected])

    // The request goes sealed to the Mac, and its receipt comes back as the answer.
    let request = try phone.sign(payload: Data("{}".utf8), purpose: .remoteRequest)
    let requestID = UUID()
    // Long enough for a hosted runner to seal, send and answer; the answer ends it sooner.
    let waiting = Task { await companion.exchange(.request(request), to: mac.id, answer: requestID, timeout: .seconds(30)) }
    try await eventually { server.sent.contains {
      if case .envelope = $0 {
        true
      } else {
        false
      }
    } }
    let receipt = try mac.sign(payload: RequestReceipt(requestID: requestID, grantID: grant.grantID, phoneID: phone.id, macID: mac.id,
                                                       accountScope: grant.accountScope, wireHash: RequestReceipt.hash(of: request),
                                                       requestExpiresAt: now + 300_000, revision: 1, status: .accepted, protectedOutcome: true,
                                                       message: "Accepted by the Mac", acceptedAt: now, updatedAt: now, expiresAt: now + 86_400_000,
                                                       result: nil).encoded(), purpose: .remoteReceipt)
    let id = UUID()
    let sealed = try Sealing.seal(LinkMessage.receipt(receipt).encoded(), to: phoneSealing.key.publicKey,
                                  info: Sealing.envelopeInfo(from: mac.id, to: phone.id, id: id))
    try server.deliver(.envelope(.init(id: id, from: mac.id, to: phone.id, expiresAt: Int64.max, wake: .none, sealed: sealed)))
    #expect(await waiting.value == receipt)

    // The next one: the server says the Mac went to sleep, so the request is handed to iCloud at once, not after the wait.
    let second = Task { await companion.exchange(.request(request), to: mac.id, answer: UUID(), timeout: .seconds(30)) }
    try await eventually { server.sent.filter {
      if case .envelope = $0 {
        true
      } else {
        false
      }
    }.count == 2 }
    let started = ContinuousClock.now
    let asleep = ServerFrame.Presence(deviceID: mac.id, state: .asleep, since: now + 1000)
    try server.deliver(.presence(asleep))
    #expect(await second.value == nil)
    // Well short of the exchange's 30 seconds, with room for a hosted runner, which can be ten times slower.
    #expect(ContinuousClock.now - started < .seconds(20) && companion.reachableMacs.isEmpty && presence == [mac.id: asleep])
    // Until it's back, nothing goes that way.
    #expect(await companion.exchange(.request(request), to: mac.id, answer: UUID(), timeout: .seconds(30)) == nil)

    companion.stop()
    #expect(companion.connected.isEmpty && companion.reachableMacs.isEmpty && presence.isEmpty)
  }

  /// A task host of the account hands this phone a grant: it counts only when the account's book has that host, whatever the server lists. A
  /// device asking to join shows, and the phone starts comparing digits with it at once.
  @Test func aHostsGrantCountsOnlyWhenTheAccountsBookHasTheHost() async throws {
    let mac = DeviceIdentity()
    let host = DeviceIdentity()
    let stranger = DeviceIdentity()
    let phone = DeviceIdentity()
    let phoneKey = try phone.publicIdentity.publicKey
    let now = Int64(Date.now.timeIntervalSince1970 * 1000)
    let grant = try PairingGrant(grantID: UUID(), claimID: UUID(), macID: mac.id, accountScope: String(repeating: "a", count: 64), macName: "Studio Mac",
                                 macPublicKey: mac.publicIdentity.publicKey, phoneID: phone.id, phoneName: "iPhone", phonePublicKey: phoneKey,
                                 issuedAt: now - 1000, expiresAt: now + 86_400_000, revision: 1, status: .active)
    let servers = Servers()
    let companion = CompanionServer(socket: { _, _ in servers.make() })
    var granted: [(PairingGrant, ServerAddress)] = []
    companion.onHostGrant = { granted.append(($0, $1)) }
    let root = try ServerLink.Root(id: mac.id, publicKey: mac.publicIdentity.publicKey)
    let address = ServerAddress(macID: mac.id, host: "shifting.example.com", pin: nil, root: root, issuedAt: now, expiresAt: now + 86_400_000)
    // The account's book: the host and another Mac, let in by the first one, which is paired with this phone.
    let old = DeviceIdentity()
    func device(_ identity: DeviceIdentity, _ kind: ServerAccount.Device.Kind) throws -> AccountChange.Device {
      try .init(id: identity.id, name: "Device", publicKey: identity.publicIdentity.publicKey, kind: kind)
    }
    var book = try AccountBook(first: device(mac, .mac))
    for new in try [device(host, .host), device(old, .mac), device(phone, .phone)] {
      try book.follow(book.change(.letIn(new), by: mac))
    }
    let memo = MemoKeeper()
    memo.change { ring in
      ring.own = phone.id
      ring.begin(book.forAnother, by: mac.id, in: mac.id)
    }
    companion.start([mac.id: address], grants: [grant], phone: phone, sealing: [SealingKeyPair(key: .init(), createdAt: .now)], memo: memo)
    try await eventually { servers.all.count == 1 }
    let server = servers.all[0]
    try server.deliver(.challenge(nonce: Data(repeating: 7, count: 32)))
    try server.deliver(.welcome(protocolVersion: 1, features: ["book"], run: UUID(), keys: [], peers: [], admin: false))
    // The server lists one more, as a Mac that was taken off long ago signed it.
    let entry = try AccountEntry(rootID: mac.id, deviceID: stranger.id, name: "Cloud host", publicKey: stranger.publicIdentity.publicKey, approvedBy: mac.id,
                                 approvedAt: now, kind: .host).signed(by: mac)
    let note = try ServerMember(macID: mac.id, phoneID: phone.id, phoneName: "iPhone", phonePublicKey: phoneKey, issuedAt: now,
                                expiresAt: now + 86_400_000).signed(by: mac)
    let account = ServerAccount(email: "jane@example.com", admin: false, rootID: mac.id, waiting: [],
                                devices: [.init(deviceID: old.id, name: "Old Mac", kind: .host, joinedAt: now)], entries: [entry, note], removed: [])
    try server.deliver(.account(account))
    func handed(by signer: DeviceIdentity, as hostID: UUID) throws -> Data {
      let grant = try PairingGrant(grantID: UUID(), claimID: UUID(), macID: hostID, accountScope: PairingAccount.scope(hostID: hostID), macName: "Cloud host",
                                   macPublicKey: signer.publicIdentity.publicKey, phoneID: phone.id, phoneName: "iPhone", phonePublicKey: phoneKey,
                                   issuedAt: now - 1000, expiresAt: now + 86_400_000, revision: 1, status: .active)
      return try HostGrant(grant: signer.sign(payload: grant.encoded(), purpose: .pairingGrant)).document()
    }
    // One that the book doesn't have, or another key under the host's name, counts for nothing, nor does a Mac that the server calls a host.
    try server.deliver(.exchange(deviceID: stranger.id, document: handed(by: stranger, as: stranger.id)))
    try server.deliver(.exchange(deviceID: old.id, document: handed(by: old, as: old.id)))
    try server.deliver(.exchange(deviceID: host.id, document: handed(by: stranger, as: host.id)))
    try await Task.sleep(for: .milliseconds(200))
    #expect(granted.isEmpty)
    try server.deliver(.exchange(deviceID: host.id, document: handed(by: host, as: host.id)))
    try await eventually { granted.count == 1 }
    #expect(granted.first?.0.macID == host.id && granted.first?.1.macID == host.id && granted.first?.1.host == "shifting.example.com"
      && granted.first?.1.root == root)

    let travel = DeviceIdentity()
    func asks(mostDevices: Int) throws {
      try server.deliver(.account(ServerAccount(email: account.email, admin: false, rootID: mac.id,
                                                waiting: [.init(deviceID: travel.id, name: "Travel Mac", kind: .mac, publicKey: travel.publicIdentity.publicKey,
                                                                askedAt: now, expiresAt: now + 86_400_000)],
                                                devices: [.init(deviceID: mac.id, name: "Studio Mac", kind: .mac, joinedAt: now)], entries: account.entries,
                                                removed: [], mostDevices: mostDevices)))
    }
    func starts() -> Int {
      server.sent.count { frame in
        guard case let .exchange(deviceID, document) = frame, case let .start(_, name)? = ApprovalStep.read(document) else { return false }
        return deviceID == travel.id && name == "iPhone"
      }
    }
    // With all the devices the account can have, it shows but there's nothing to compare until one is removed.
    try asks(mostDevices: 1)
    try await eventually { companion.asking.map(\.full) == [1] }
    #expect(starts() == 0)
    try asks(mostDevices: 2)
    try await eventually { companion.asking.map(\.id) == [travel.id] && companion.asking.first?.full == nil }
    // It names this phone as it paired, for the asking device to show beside the digits.
    try await eventually { starts() == 1 }
    // Until its digits are in and its own person says they match, nothing to approve.
    #expect(companion.asking.first?.confirmed == false && companion.asking.first.map { companion.approve($0, digits: "000000") } == false)
    // Travel Mac was away and heard nothing of it, so the phone starts over, for as long as there are no digits.
    try await eventually { starts() == 2 }
    companion.stop()
  }

  @Test func chatRunsOnAServerThatHasItWhateverAnotherMacsIsCalled() async throws {
    let phone = DeviceIdentity()
    let now = Int64(Date.now.timeIntervalSince1970 * 1000)
    var addresses: [UUID: ServerAddress] = [:]
    let macs = [DeviceIdentity(), DeviceIdentity()]
    let grants = try zip(["cloud.example.com", "shifting.example.com"], macs).map { host, mac in
      addresses[mac.id] = ServerAddress(macID: mac.id, host: host, pin: nil, issuedAt: now, expiresAt: now + 86_400_000)
      return try PairingGrant(grantID: UUID(), claimID: UUID(), macID: mac.id, accountScope: String(repeating: "a", count: 64), macName: "Test Mac",
                              macPublicKey: mac.publicIdentity.publicKey, phoneID: phone.id, phoneName: "Test iPhone",
                              phonePublicKey: phone.publicIdentity.publicKey, issuedAt: now - 1000, expiresAt: now + 86_400_000, revision: 1, status: .active)
    }
    let made = OSAllocatedUnfairLock<[String: ScriptedServer]>(initialState: [:])
    let companion = CompanionServer(socket: { url, _ in
      let server = ScriptedServer()
      made.withLock { $0[url.host() ?? ""] = server }
      return server
    })
    func start() {
      companion.start(addresses, grants: grants, phone: phone, sealing: [SealingKeyPair(key: .init(), createdAt: .now)])
    }
    // The server's current connection says hello back.
    func welcome(_ host: String, features: [String]) throws -> ScriptedServer {
      let server = try #require(made.withLock { $0[host] })
      try server.deliver(.challenge(nonce: Data(repeating: 7, count: 32)))
      try server.deliver(.welcome(protocolVersion: 1, features: features, run: UUID(), keys: [], peers: [], admin: false))
      return server
    }
    companion.update(chat: true)
    start()
    #expect(companion.chatHost == "cloud.example.com")
    try await eventually { made.withLock { $0.count } == 2 }

    // One that welcomes this iPhone without chat has none, so chat moves to the other.
    let quiet = try #require(made.withLock { $0["shifting.example.com"] })
    try welcome("cloud.example.com", features: []).deliver(.account(account(of: phone, from: macs[0])))
    try await eventually { companion.chatHost == "shifting.example.com" && made.withLock { $0["shifting.example.com"] } !== quiet }
    let talks = try welcome("shifting.example.com", features: ["chat"])
    let line = ChatAction.catchUp([]).line
    try await eventually { companion.send(chat: line) }
    try await eventually { talks.lines.contains(line) }

    // It stays there when the app closes and opens again.
    companion.stop()
    start()
    #expect(companion.chatHost == "shifting.example.com")
    companion.stop()

    // Not once this phone is in an account: whoever has one of its Macs can name a server of their own, which has it.
    let memo = MemoKeeper()
    var book = try AccountBook(first: .init(id: macs[0].id, name: "Mac", publicKey: macs[0].publicIdentity.publicKey, kind: .mac))
    try book.follow(book.change(.letIn(.init(id: phone.id, name: "iPhone", publicKey: phone.publicIdentity.publicKey, kind: .phone)), by: macs[0]))
    memo.change { ring in
      ring.own = phone.id
      ring.begin(book.forAnother, by: macs[0].id, in: macs[0].id)
      ring.home = .init(host: "cloud.example.com", pin: nil, account: UUID())
    }
    companion.start(addresses, grants: grants, phone: phone, sealing: [SealingKeyPair(key: .init(), createdAt: .now)], memo: memo)
    #expect(companion.chatHost == "cloud.example.com" && companion.hasNoChat)
    companion.stop()
  }

  /// Whoever has one of the person's Macs can have it say that their account is somewhere else.
  @Test func aPhoneStaysInItsAccountWhateverOneOfItsMacsSays() throws {
    let (phone, studio, travel) = (DeviceIdentity(), DeviceIdentity(), DeviceIdentity())
    func device(_ identity: DeviceIdentity, _ kind: ServerAccount.Device.Kind = .mac) throws -> AccountChange.Device {
      try .init(id: identity.id, name: "Mac", publicKey: identity.publicIdentity.publicKey, kind: kind)
    }
    let now = Int64(Date.now.timeIntervalSince1970 * 1000)
    // The Travel Mac was paired last.
    let grants = try [(studio, now - 2000), (travel, now - 1000)].map { mac, at in
      try PairingGrant(grantID: UUID(), claimID: UUID(), macID: mac.id, accountScope: String(repeating: "a", count: 64), macName: "Test Mac", macPublicKey: mac.publicIdentity.publicKey,
                       phoneID: phone.id, phoneName: "Test iPhone", phonePublicKey: phone.publicIdentity.publicKey, issuedAt: at, expiresAt: now + 86_400_000, revision: 1, status: .active)
    }
    func says(_ mac: DeviceIdentity, _ host: String, first: DeviceIdentity) throws -> [UUID: ServerAddress] {
      try [mac.id: ServerAddress(macID: mac.id, host: host, pin: nil, root: .init(id: first.id, publicKey: first.publicIdentity.publicKey), issuedAt: now, expiresAt: now + 86_400_000)]
    }
    let (here, there) = ("cloud.example.com", "a.example.net")
    let companion = CompanionServer(socket: { _, _ in ScriptedServer() })
    let memo = MemoKeeper()
    func start(_ all: [UUID: ServerAddress]..., grants some: [PairingGrant]? = nil) -> [String] {
      companion.start(all.reduce(into: [:]) { $0.merge($1) { $1 } }, grants: some ?? grants, phone: phone, sealing: [SealingKeyPair(key: .init(), createdAt: .now)], memo: memo)
      return companion.connected.keys.sorted()
    }
    // While it knows none yet, it goes by the one that was paired last.
    #expect(try start(says(studio, here, first: studio), says(travel, there, first: travel)) == [there, here] && companion.chatHost == there)
    companion.stop()

    var book = try AccountBook(first: device(studio))
    for (new, by) in try [(device(travel), studio), (device(phone, .phone), studio), (device(phone, .phone), travel)] {
      try book.follow(book.change(.letIn(new), by: by))
    }
    memo.change { ring in
      ring.begin(book.forAnother, by: studio.id, in: studio.id)
      ring.home = .init(host: here, pin: nil, account: UUID())
    }
    #expect(try start(says(studio, here, first: studio), says(travel, there, first: travel)) == [there, here] && companion.chatHost == here)
    #expect(try start(says(studio, here, first: studio), says(travel, here, first: travel)) == [here])
    #expect(memo.ring.account == studio.id && memo.ring.book?.head == book.head)

    // Once it's taken off, it has no say at all, and that stays known.
    let removal = try book.change(.takeOff([travel.id]), by: studio)
    memo.change { $0.follow([removal], after: book.number) }
    for _ in 0 ..< 2 {
      #expect(try start(says(studio, here, first: studio), says(travel, there, first: travel)) == [here] && companion.chatHost == here)
      companion.stop()
      #expect(memo.ring.ended == [travel.id] && memo.ring.account == studio.id)
    }
    // But its person may pair it with that one anew, which goes first then, until it said who's in its account.
    let again = try PairingGrant(grantID: UUID(), claimID: UUID(), macID: travel.id, accountScope: String(repeating: "a", count: 64), macName: "Test Mac", macPublicKey: travel.publicIdentity.publicKey,
                                 phoneID: phone.id, phoneName: "Test iPhone", phonePublicKey: phone.publicIdentity.publicKey, issuedAt: now - 3000, expiresAt: now + 86_400_000, revision: 1, status: .active)
    let other = CompanionServer(socket: { _, _ in ScriptedServer() })
    try other.start(says(studio, here, first: studio).merging(says(travel, there, first: travel)) { $1 }, grants: [grants[0], again], phone: phone, sealing: [SealingKeyPair(key: .init(), createdAt: .now)],
                    memo: MemoKeeper(memo.ring))
    #expect(other.chatHost == there && other.connected.count == 2)
    other.stop()
    // Not even when it's the only one: this phone stays where its account is.
    let only = grants.filter { $0.macID == travel.id }
    #expect(try start(says(travel, there, first: studio), grants: only) == [here] && start(says(travel, here, first: travel), grants: only) == [here])
    #expect(try start(says(travel, here, first: studio), grants: only) == [here] && memo.ring.ended == [travel.id])
    companion.stop()
  }

  /// Whoever has the one Mac that an iPhone is paired with can name the person's server without its key, by a wrong one, or a server of their own. The
  /// phone knows itself where its account is, stays there to hear that this Mac was taken off, and goes along with it only once the two are paired again.
  @Test func aPhoneKnowsItselfWhereItsAccountIs() async throws {
    let (phone, studio, travel) = (DeviceIdentity(), DeviceIdentity(), DeviceIdentity())
    let now = Int64(Date.now.timeIntervalSince1970 * 1000), whole = String(repeating: "A", count: 64), wrong = String(repeating: "B", count: 64)
    func grant(at: Int64) throws -> PairingGrant {
      try PairingGrant(grantID: UUID(), claimID: UUID(), macID: travel.id, accountScope: String(repeating: "a", count: 64), macName: "Test Mac", macPublicKey: travel.publicIdentity.publicKey,
                       phoneID: phone.id, phoneName: "Test iPhone", phonePublicKey: phone.publicIdentity.publicKey, issuedAt: at, expiresAt: now + 86_400_000, revision: 1, status: .active)
    }
    var book = try AccountBook(first: .init(id: studio.id, name: "Mac", publicKey: studio.publicIdentity.publicKey, kind: .mac))
    for (id, key, kind, by) in [(travel.id, travel, ServerAccount.Device.Kind.mac, studio), (phone.id, phone, .phone, travel)] {
      try book.follow(book.change(.letIn(.init(id: id, name: "Device", publicKey: key.publicIdentity.publicKey, kind: kind)), by: by))
    }
    let before = try grant(at: now - 1000), (studioKey, travelKey) = try (studio.publicIdentity.publicKey, travel.publicIdentity.publicKey)
    for (home, host, pin, isElsewhere) in [(whole, "192.168.1.20", nil, false), (whole, "192.168.1.20", wrong, true), (nil, "192.168.1.20", wrong, false), (nil, "a.example.net", nil, true)] as [(String?, String, String?, Bool)] {
      let memo = MemoKeeper()
      memo.change { ring in
        ring.own = phone.id
        ring.begin(book.forAnother, by: travel.id, in: studio.id)
        ring.home = .init(host: "192.168.1.20", pin: home, account: UUID())
        ring.pair(withMacs: [travel.id: .init(key: travelKey, ids: [before.grantID])], now: now)
      }
      let servers = Servers(), companion = CompanionServer(socket: { _, _ in servers.make() })
      var moved: [Set<UUID>] = []
      companion.onMoved = { macs, _ in moved.append(macs) }
      let mine = CompanionServer.key(.init(macID: studio.id, host: "192.168.1.20", pin: home, issuedAt: now, expiresAt: now + 1))
      let address = ServerAddress(macID: travel.id, host: host, pin: pin, root: .init(id: studio.id, publicKey: studioKey), issuedAt: now, expiresAt: now + 86_400_000)
      // Also while its one Mac names none.
      for addresses in [[travel.id: address], [:], [travel.id: address]] {
        companion.start(addresses, grants: [before], phone: phone, sealing: [SealingKeyPair(key: .init(), createdAt: .now)], memo: memo)
        #expect(companion.chatServer == mine && companion.connected.keys.contains(mine) && companion.connected.count == (isElsewhere && !addresses.isEmpty ? 2 : 1), "\(host) \(pin ?? "none")")
      }
      #expect(moved == (isElsewhere ? [[travel.id], [], [travel.id]] : []), "\(host) \(pin ?? "none")")
      // A Mac that names this very server in another way counts as moved too, once this phone can't get there in its own.
      try await eventually {
        // Also one that is only being opened.
        servers.all.forEach { $0.end(1006) }
        return moved.last == [travel.id]
      }
      // Nor does that come and go with each try.
      let (said, tries) = (moved.count, servers.all.count)
      try await eventually { servers.all.count > tries }
      try await Task.sleep(for: .milliseconds(50))
      #expect(moved.count == said, "\(host) \(pin ?? "none")")
      try companion.start([travel.id: address], grants: [grant(at: now)], phone: phone, sealing: [SealingKeyPair(key: .init(), createdAt: .now)], memo: memo)
      // Also with another kind of key for the same server, as its person says so.
      #expect(companion.chatServer != mine && companion.connected.count == (isElsewhere ? 2 : 1) && (moved.last ?? []).isEmpty, "\(host) \(pin ?? "none")")
      companion.stop()
    }
  }

  /// A Mac on this phone's own server that isn't in this phone's account is named, also where the phone is in that Mac's just now. While the server says
  /// nothing, all stays as it was.
  @Test func aMacInAnotherAccountOnTheSameServerIsNamed() async throws {
    let (phone, studio, travel) = (DeviceIdentity(), DeviceIdentity(), DeviceIdentity())
    let now = Int64(Date.now.timeIntervalSince1970 * 1000), account = UUID()
    let grants = try [studio, travel].map { mac in
      try PairingGrant(grantID: UUID(), claimID: UUID(), macID: mac.id, accountScope: String(repeating: "a", count: 64), macName: "Test Mac", macPublicKey: mac.publicIdentity.publicKey,
                       phoneID: phone.id, phoneName: "Test iPhone", phonePublicKey: phone.publicIdentity.publicKey, issuedAt: now - 1000, expiresAt: now + 86_400_000, revision: 1, status: .active)
    }
    var book = try AccountBook(first: .init(id: studio.id, name: "Mac", publicKey: studio.publicIdentity.publicKey, kind: .mac))
    for (key, kind, by) in [(travel, ServerAccount.Device.Kind.mac, studio), (phone, .phone, travel)] {
      try book.follow(book.change(.letIn(.init(id: key.id, name: "Device", publicKey: key.publicIdentity.publicKey, kind: kind)), by: by))
    }
    // Whether the phone is in its own account, the Macs that the server lists in the one it's in, and who's named.
    for (isOwn, listed, named) in [(true, [travel], [studio.id]), (true, [travel, studio], []), (false, [studio], [studio.id]), (false, [travel], [travel.id])] as [(Bool, [DeviceIdentity], Set<UUID>)] {
      let memo = MemoKeeper(), servers = Servers()
      memo.change { ring in
        ring.own = phone.id
        ring.begin(book.forAnother, by: travel.id, in: studio.id)
        ring.home = .init(host: "cloud.example.com", pin: nil, account: account)
      }
      let companion = CompanionServer(socket: { _, _ in servers.make() })
      var moved: Set<UUID> = []
      companion.onMoved = { macs, _ in moved = macs }
      companion.start([studio.id: .init(macID: studio.id, host: "cloud.example.com", pin: nil, issuedAt: now, expiresAt: now + 86_400_000),
                       travel.id: .init(macID: travel.id, host: "cloud.example.com", pin: nil, issuedAt: now, expiresAt: now + 86_400_000)],
                      grants: grants, phone: phone, sealing: [SealingKeyPair(key: .init(), createdAt: .now)], memo: memo)
      #expect(moved.isEmpty)
      try await eventually { servers.all.count == 1 }
      try servers.all[0].deliver(.challenge(nonce: Data(repeating: 7, count: 32)))
      try servers.all[0].deliver(.welcome(protocolVersion: 1, features: [], run: UUID(), keys: [], peers: [], admin: false))
      // In another account it's by a note of that one's Mac.
      let note = try ServerMember(macID: listed[0].id, phoneID: phone.id, phoneName: "Test iPhone", phonePublicKey: phone.publicIdentity.publicKey, issuedAt: now, expiresAt: now + 86_400_000)
      try servers.all[0].deliver(.account(ServerAccount(email: "jane@example.com", admin: false, rootID: studio.id, waiting: [],
                                                        devices: listed.map { .init(deviceID: $0.id, name: "Mac", kind: .mac, joinedAt: 1) },
                                                        entries: isOwn ? [] : [note.signed(by: listed[0])], removed: [], id: isOwn ? account : UUID())))
      try await eventually { companion.chatAccount != nil && moved == named }
      servers.all[0].end(1006)
      try await eventually { servers.all.count == 2 }
      #expect(moved == named, "\(isOwn) \(listed.count)")
      companion.stop()
    }
  }

  /// A stolen Mac that's still signed in to the person's iCloud can take the other Macs' notes away there, or put old ones back, and name a server of its
  /// own: this phone goes by what each of the others said last, unless that one left its server.
  @Test func aMacsLastWordOnItsServerHolds() throws {
    let (phone, studio, travel) = (DeviceIdentity(), DeviceIdentity(), DeviceIdentity())
    let now = Int64(Date.now.timeIntervalSince1970 * 1000)
    let grant = try PairingGrant(grantID: UUID(), claimID: UUID(), macID: studio.id, accountScope: String(repeating: "a", count: 64), macName: "Test Mac", macPublicKey: studio.publicIdentity.publicKey,
                                 phoneID: phone.id, phoneName: "Test iPhone", phonePublicKey: phone.publicIdentity.publicKey, issuedAt: now - 1000, expiresAt: now + 86_400_000, revision: 1, status: .active)
    func note(_ host: String, at: Int64, for lifetime: Int64 = 86_400_000) -> ServerAddress {
      .init(macID: studio.id, host: host, pin: nil, issuedAt: at, expiresAt: at + lifetime)
    }
    let servers = Servers(), memo = MemoKeeper()
    let companion = CompanionServer(socket: { _, _ in servers.make() })
    let last = note("cloud.example.com", at: now), older = note("a.example.net", at: now - 1), newer = note("shifting.example.com", at: now + 1)
    // While the app is closed, and nothing says otherwise.
    #expect(companion.address(of: studio.id, noted: nil, last: last) == last && companion.address(of: studio.id, noted: older, last: last) == last)
    var book = try AccountBook(first: .init(id: studio.id, name: "Mac", publicKey: studio.publicIdentity.publicKey, kind: .mac))
    try book.follow(book.change(.letIn(.init(id: phone.id, name: "iPhone", publicKey: phone.publicIdentity.publicKey, kind: .phone)), by: studio))
    memo.change { ring in
      ring.own = phone.id
      ring.begin(book.forAnother, by: studio.id, in: studio.id)
    }
    companion.start([studio.id: last], grants: [grant], phone: phone, sealing: [SealingKeyPair(key: .init(), createdAt: .now)], memo: memo)
    #expect(companion.address(of: studio.id, noted: nil, last: last) == last && companion.address(of: studio.id, noted: older, last: last) == last)
    #expect(companion.address(of: studio.id, noted: newer, last: last) == newer && companion.address(of: studio.id, noted: older, last: nil) == older)
    // It's over by itself after a while, and for a Mac that isn't in the account, as one that signed itself out.
    #expect(companion.address(of: studio.id, noted: nil, last: note("cloud.example.com", at: now - 100, for: 50)) == nil)
    #expect(companion.address(of: travel.id, noted: nil, last: last) == nil)
    // One that left its server says so by a note that was over at once.
    #expect(companion.address(of: studio.id, noted: note("none", at: now - 1, for: 1), last: note("cloud.example.com", at: now - 2)) == nil)
    companion.stop()
  }

  /// A server ends the first of two connections by one phone's ID, so there's one for each server, however its Macs write its key. A key that only begins
  /// like another one's is another server's.
  @Test func aServerThatItsMacsNameInTwoWaysHasOneConnection() throws {
    let (phone, studio, travel) = (DeviceIdentity(), DeviceIdentity(), DeviceIdentity())
    let now = Int64(Date.now.timeIntervalSince1970 * 1000), short = String(repeating: "0", count: 20)
    let (whole, other) = (short + String(repeating: "A", count: 44), short + String(repeating: "B", count: 44))
    let grants = try [studio, travel].map { mac in
      try PairingGrant(grantID: UUID(), claimID: UUID(), macID: mac.id, accountScope: String(repeating: "a", count: 64), macName: "Test Mac", macPublicKey: mac.publicIdentity.publicKey,
                       phoneID: phone.id, phoneName: "Test iPhone", phonePublicKey: phone.publicIdentity.publicKey, issuedAt: now - 1000, expiresAt: now + 86_400_000, revision: 1, status: .active)
    }
    for (host, pins, count) in [("cloud.example.com", [whole, short], 1), ("cloud.example.com", [nil, whole], 1), ("cloud.example.com", [whole, whole], 1),
                                ("cloud.example.com", [whole, other], 2), ("shifting.example.com", [whole, whole], 2)] as [(String, [String?], Int)]
    {
      let companion = CompanionServer(socket: { _, _ in ScriptedServer() })
      companion.start([studio.id: .init(macID: studio.id, host: "cloud.example.com", pin: pins[0], issuedAt: now, expiresAt: now + 1),
                       travel.id: .init(macID: travel.id, host: host, pin: pins[1], issuedAt: now, expiresAt: now + 1)],
                      grants: grants, phone: phone, sealing: [SealingKeyPair(key: .init(), createdAt: .now)])
      #expect(companion.connected.count == count, "\(host) \(pins)")
      companion.stop()
    }
    #expect(CompanionServer.name("cloud.example.com", pin: whole) == "cloud.example.com · 0000-0000")
    // Only a build that has the service's address says its name, and only for that address.
    #expect(CompanionServer.name("cloud.example.com", service: "cloud.example.com") == CompanionServer.serviceName)
    #expect(CompanionServer.name("cloud.example.com", pin: whole, service: "cloud.example.com") == "cloud.example.com · 0000-0000")
    #expect(CompanionServer.name("cloud.example.com", service: "") == "cloud.example.com" && CompanionServer.name("shifting.example.com", service: "cloud.example.com") == "shifting.example.com")
  }

  @Test func anActivitysTokenGoesToItsMacsServerAndItsMacHearsWhichTaskItFollows() async throws {
    let mac = DeviceIdentity()
    let phone = DeviceIdentity()
    let macSealing = P256.KeyAgreement.PrivateKey()
    let now = Int64(Date.now.timeIntervalSince1970 * 1000)
    let grant = try PairingGrant(grantID: UUID(), claimID: UUID(), macID: mac.id, accountScope: String(repeating: "a", count: 64), macName: "Test Mac",
                                 macPublicKey: mac.publicIdentity.publicKey, phoneID: phone.id, phoneName: "Test iPhone",
                                 phonePublicKey: phone.publicIdentity.publicKey, issuedAt: now - 1000, expiresAt: now + 86_400_000, revision: 1, status: .active)
    let servers = Servers()
    let companion = CompanionServer(socket: { _, _ in servers.make() })
    // Started before the app reached the server: both wait for it.
    let activity = UUID()
    companion.follow(activity: activity, task: "task-41", on: mac.id, until: .now.addingTimeInterval(3600))
    companion.activityToken(Data([1]), for: activity)
    let address = ServerAddress(macID: mac.id, host: "shifting.example.com", pin: nil, issuedAt: now, expiresAt: now + 86_400_000)
    companion.start([mac.id: address], grants: [grant], phone: phone, sealing: [SealingKeyPair(key: .init(), createdAt: .now)])
    try await eventually { servers.all.count == 1 }
    let server = servers.all[0]
    try server.deliver(.challenge(nonce: Data(repeating: 7, count: 32)))
    let note = try SealingKey(deviceID: mac.id, key: macSealing.publicKey.derRepresentation, issuedAt: now, expiresAt: now + 86_400_000).signed(by: mac)
    try server.deliver(.welcome(protocolVersion: 1, features: [], run: UUID(), keys: [note], peers: [.init(deviceID: mac.id, state: .connected, since: now)],
                                admin: false))

    // The server gets the token for Apple; the Mac, sealed, which task the activity follows, signed by this phone.
    func tokens() -> [ServerFrame.ActivityToken] {
      server.sent.compactMap {
        guard case let .activityToken(token) = $0 else { return nil }
        return token
      }
    }
    try await eventually { tokens().map(\.token) == [Data([1])] }
    #expect(tokens().first?.activityID == activity && tokens().first?.topic.hasSuffix(".push-type.liveactivity") == true)
    func follows() -> [ActivityFollow] {
      server.sent.compactMap {
        guard case let .envelope(envelope) = $0,
              let payload = try? Sealing.open(envelope.sealed, with: macSealing, info: Sealing.envelopeInfo(from: phone.id, to: mac.id, id: envelope.id)),
              case let .activityFollow(signed) = try? LinkMessage.decode(payload) else { return nil }
        return try? ActivityFollow.open(signed, phoneID: phone.id, publicKey: phone.publicIdentity.publicKey, macID: mac.id, now: now)
      }
    }
    try await eventually { !follows().isEmpty }
    #expect(follows().allSatisfy { $0.activityID == activity && $0.taskID == "task-41" })

    // A new token goes at once, and the end tells the server.
    companion.activityToken(Data([2]), for: activity)
    try await eventually { tokens().map(\.token) == [Data([1]), Data([2])] }
    companion.activityEnded(activity)
    try await eventually { server.sent.contains(.activityEnded(activityID: activity)) }
    companion.stop()
  }
}

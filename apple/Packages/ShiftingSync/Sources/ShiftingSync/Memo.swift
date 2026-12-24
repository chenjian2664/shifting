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
#if canImport(CryptoKit)
  import CryptoKit
#else
  import Crypto
#endif
import Foundation

public extension SignaturePurpose {
  /// The memo keys a device knows, given to another device of its person.
  static let memoKeys = SignaturePurpose("memoKeys")
}

/// Sealing what a person keeps in their memo, so their own devices open it and the server that keeps it can't. A device seals with the
/// first of the 32-byte keys it knows, and gives all of them to the others, which open whatever any of them sealed.
///
/// The sealed bytes are a version, the first 8 bytes of the key's SHA-256, a 12-byte nonce, the AES-256-GCM ciphertext and its 16-byte
/// tag, bound to what they are and to their ID, so the server can't pass one off as another.
public enum Memo {
  public enum Part: String, Sendable {
    /// A note's words, and what its files are called.
    case message
    case file
    /// A picture's small version.
    case small
  }

  /// How many bytes sealing adds.
  public static let sealBytes = 37
  private static let version: UInt8 = 1

  public static func newKey() -> Data {
    SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
  }

  public static func seal(_ plain: Data, as part: Part, id: UUID, with key: Data) throws -> Data {
    guard let sealed = try AES.GCM.seal(plain, using: SymmetricKey(data: key), authenticating: binding(part, id)).combined else { throw PairingError.invalidData }
    return Data([version]) + keyID(key) + sealed
  }

  /// Nil when none of these keys sealed it, as with one that a new device still waits for, or when it isn't what was sealed.
  public static func open(_ sealed: Data, as part: Part, id: UUID, with keys: [Data]) -> Data? {
    guard sealed.count >= sealBytes, sealed.first == version, let key = keys.first(where: { sealed.dropFirst().starts(with: keyID($0)) }),
          let box = try? AES.GCM.SealedBox(combined: Data(sealed.dropFirst(9))) else { return nil }
    return try? AES.GCM.open(box, using: SymmetricKey(data: key), authenticating: binding(part, id))
  }

  private static func keyID(_ key: Data) -> Data {
    Data(SHA256.hash(data: key).prefix(8))
  }

  private static func binding(_ part: Part, _ id: UUID) -> Data {
    Data("Shifting.memo.\(part.rawValue)\n\(id.uuidString.lowercased())".utf8)
  }
}

/// What a device knows of its person's memo: the keys, and which of the person's other devices may have them.
///
/// A key belongs to a round. Once a device may no longer have the keys, the next one starts a new round: what's sealed takes a key of the
/// newest, which that device never gets, and the older ones still open what they sealed.
public struct MemoRing: Codable, Equatable, Sendable {
  public struct Key: Codable, Equatable, Sendable {
    public let key: Data
    public let round: Int
  }

  /// One that may have no key: a Cloud host, which others may run, or a device taken off the account. Only being let in later than `since`
  /// changes that.
  public struct Out: Codable, Equatable, Sendable {
    public let id: UUID
    public let since: Int64
  }

  struct Device: Codable, Equatable, Sendable {
    let id: UUID
    /// The first device of the account it's in.
    let root: UUID
    /// When it was let in; nil for a phone paired with this computer, which alone answers for it.
    var since: Int64?
    /// Which device let it in; nil for the account's first one, and where that isn't known.
    var by: UUID?
    /// How many keys it said it has.
    var has = 0
    var isOut = false
  }

  /// The newest round's first, and in a round this device's own before the others'. The first one seals.
  public private(set) var keys: [Key]
  private(set) var devices: [Device] = []

  public init(key: Data = Memo.newKey()) {
    keys = [Key(key: key, round: 0)]
  }

  /// A device of the account that may have the keys.
  public func lets(_ id: UUID, in root: UUID) -> Bool {
    index(of: id, in: root).map { !devices[$0].isOut } ?? false
  }

  public func isOut(_ id: UUID, in root: UUID) -> Bool {
    index(of: id, in: root).map { devices[$0].isOut } ?? false
  }

  /// It said it has all of these keys.
  public func hasAll(_ id: UUID, in root: UUID) -> Bool {
    index(of: id, in: root).map { devices[$0].has == keys.count } ?? false
  }

  public func out(in root: UUID) -> [Out] {
    devices.filter { $0.root == root && $0.isOut }.map { Out(id: $0.id, since: $0.since ?? 0) }
  }

  /// The account's computers that may have the keys, as this device knows them.
  public func known(in root: UUID) -> [UUID] {
    devices.filter { $0.root == root && !$0.isOut && $0.since != nil }.map(\.id)
  }

  /// What the device that let this one in told it, before it takes anyone else for one of the account.
  public mutating func start(out: [UUID], known: [UUID], in root: UUID, now: Int64) {
    for id in out {
      addOut(id, since: now, in: root)
    }
    for id in known where index(of: id, in: root) == nil {
      devices.append(Device(id: id, root: root, since: 0))
    }
  }

  /// Follows an account's list: its computers, by when each was let in and by whom; the phones paired with this one, nil when that isn't
  /// known; and who was taken off. The server names the Cloud hosts, and can't take that back later.
  public mutating func follow(computers: [UUID: (since: Int64, isHost: Bool, by: UUID?)], phones: Set<UUID>?, gone: Set<UUID>, in root: UUID, now: Int64) {
    let before = readers(in: root)
    for (id, standing) in computers {
      letIn(id, since: standing.since, isHost: standing.isHost, by: standing.by, in: root)
    }
    for index in devices.indices where devices[index].root == root && devices[index].since != nil && computers[devices[index].id] == nil {
      devices[index].isOut = true
    }
    if let phones {
      devices.removeAll { $0.root == root && phones.contains($0.id) == ($0.since != nil) }
      devices += phones.subtracting(readers(in: root)).map { Device(id: $0, root: root) }
    }
    var lost = !before.isSubset(of: readers(in: root))
    for id in gone where addOut(id, since: now, in: root) {
      // Another computer's phone had the keys through that one.
      lost = lost || !before.isEmpty
    }
    if lost {
      startRound()
    }
  }

  /// A computer was let into the account then. One that was out may have the keys again, unless it was let in no later than what's known.
  public mutating func letIn(_ id: UUID, since: Int64, isHost: Bool, by: UUID? = nil, in root: UUID) {
    guard let index = index(of: id, in: root) else {
      devices.append(Device(id: id, root: root, since: since, by: by, isOut: isHost))
      return
    }
    if since > devices[index].since ?? 0 {
      devices[index] = Device(id: id, root: root, since: since, by: by, has: devices[index].isOut ? 0 : devices[index].has, isOut: isHost)
    } else {
      devices[index].by = devices[index].by ?? by
      devices[index].isOut = devices[index].isOut || isHost
    }
  }

  /// A computer was taken off here, whatever the server's list says next.
  public mutating func takeOff(_ id: UUID, in root: UUID) {
    guard let index = index(of: id, in: root), devices[index].since != nil, !devices[index].isOut else { return }
    devices[index].isOut = true
    startRound()
  }

  /// What another device of the account knows counts here too: its keys, and who may have none, unless that one was let in again since.
  public mutating func take(_ word: MemoKeys, in root: UUID, now: Int64) {
    // A round comes after the one before: one far ahead isn't any, and would leave none to come after it.
    guard word.keys.allSatisfy({ $0.round <= keys[0].round + Self.farAhead }) else { return }
    let before = readers(in: root)
    let outBefore = Set(devices.filter { $0.root == root && $0.isOut }.map(\.id))
    let all = keys + word.keys.filter { given in !keys.contains { $0.key == given.key } }
    keys = all.enumerated().sorted { ($1.element.round, $0.offset) < ($0.element.round, $1.offset) }.map(\.element)
    for one in word.out where one.id != word.to {
      let since = min(one.since, now)
      if let index = index(of: one.id, in: root) {
        if let known = devices[index].since, since >= known {
          devices[index].since = since
          devices[index].isOut = true
        }
      } else {
        addOut(one.id, since: since, in: root)
      }
    }
    // One that was taken off can still sign, for someone else too, and the server can show that: whom it let in counts only if the one that
    // knew first that it's out knows them.
    if let known = word.known.map(Set.init) {
      var lost = Set(devices.filter { $0.root == root && $0.isOut }.map(\.id)).subtracting(outBefore)
      while !lost.isEmpty {
        let theirs = devices.indices.filter { index in
          let one = devices[index]
          return one.root == root && !one.isOut && one.id != word.from && one.by.map(lost.contains) == true && !known.contains(one.id)
        }
        theirs.forEach { devices[$0].isOut = true }
        lost = Set(theirs.map { devices[$0].id })
      }
    }
    if let index = index(of: word.from, in: root) {
      devices[index].has = word.keys.count
    }
    if !before.isSubset(of: readers(in: root)) {
      startRound()
    }
  }

  private static let farAhead = 1_000_000
  /// Whoever has one of the devices could sign that so many were taken off that the ring no longer fits where it's kept.
  static let mostOut = 128

  /// False for one that's known already, and once there are so many.
  @discardableResult private mutating func addOut(_ id: UUID, since: Int64, in root: UUID) -> Bool {
    guard index(of: id, in: root) == nil, devices.count(where: \.isOut) < Self.mostOut else { return false }
    devices.append(Device(id: id, root: root, since: since, isOut: true))
    return true
  }

  private mutating func startRound() {
    keys.insert(Key(key: Memo.newKey(), round: keys[0].round + 1), at: 0)
  }

  private func readers(in root: UUID) -> Set<UUID> {
    Set(devices.filter { $0.root == root && !$0.isOut }.map(\.id))
  }

  private func index(of id: UUID, in root: UUID) -> Int? {
    devices.firstIndex { $0.id == id && $0.root == root }
  }
}

/// What a device tells another of its person's about their memo: the keys it knows, who may have none, and then which computers may.
public struct MemoKeys: Codable, Equatable, Sendable {
  public let version: Int
  public let from: UUID
  public let to: UUID
  public let keys: [MemoRing.Key]
  public let out: [MemoRing.Out]
  public let known: [UUID]?

  public init(from: UUID, to: UUID, keys: [MemoRing.Key], out: [MemoRing.Out] = [], known: [UUID] = []) {
    version = 1
    self.from = from
    self.to = to
    self.keys = keys
    self.out = out
    self.known = out.isEmpty ? nil : known
  }

  public func signed(by device: DeviceIdentity) throws -> SignedPayload {
    try device.sign(payload: PairingCodec.encode(self), purpose: .memoKeys)
  }

  public static func open(_ signed: SignedPayload, from: UUID, to: UUID, publicKey: Data) throws -> MemoKeys {
    let word = try PairingCodec.decode(MemoKeys.self, from: signed.verify(publicKey: publicKey, purpose: .memoKeys), maximumBytes: SignedPayload.maximumPayloadBytes)
    guard word.version == 1 else { throw PairingError.unsupportedVersion }
    guard word.from == from, word.to == to, word.keys.allSatisfy({ $0.key.count == 32 && $0.round >= 0 }),
          Set(word.keys.map(\.key)).count == word.keys.count else { throw PairingError.invalidData }
    return word
  }
}

/// A device's ring, kept where its identity is. A change counts once it's saved: a key that's lost loses every note it sealed.
public final class MemoKeeper: @unchecked Sendable {
  private let lock = NSLock()
  private var kept: MemoRing
  private let save: @Sendable (MemoRing) throws -> Void

  public init(_ ring: MemoRing = MemoRing(), save: @escaping @Sendable (MemoRing) throws -> Void = { _ in }) {
    kept = ring
    self.save = save
  }

  public var ring: MemoRing {
    lock.withLock { kept }
  }

  public func change(_ edit: (inout MemoRing) -> Void) {
    lock.withLock {
      var next = kept
      edit(&next)
      if next != kept, (try? save(next)) != nil {
        kept = next
      }
    }
  }

  /// The ring in `stored`, or a new one, saved before anything is sealed with it. What doesn't read is an error, never a reason for a new one.
  static func load(_ stored: Data?, save: @escaping @Sendable (Data) throws -> Void) throws -> MemoKeeper {
    let keep: @Sendable (MemoRing) throws -> Void = { ring in
      let data = try PairingCodec.encode(ring)
      // Nothing that couldn't be read back.
      guard data.count <= SignedPayload.maximumPayloadBytes else { throw PairingError.invalidData }
      try save(data)
    }
    if let stored {
      let ring = try PairingCodec.decode(MemoRing.self, from: stored, maximumBytes: SignedPayload.maximumPayloadBytes)
      guard !ring.keys.isEmpty, ring.keys.allSatisfy({ $0.key.count == 32 }) else { throw PairingError.keychainUnavailable }
      return MemoKeeper(ring, save: keep)
    }
    let ring = MemoRing()
    try keep(ring)
    return MemoKeeper(ring, save: keep)
  }
}

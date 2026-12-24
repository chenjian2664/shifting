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
// swiftformat:options --ifdef no-indent
#if canImport(CryptoKit)
import CryptoKit
#else
import Crypto
#endif
import Foundation
import ShiftingSync

public extension SignaturePurpose {
  /// A device's entry in its account's list, signed by the device that approved it.
  static let accountEntry = SignaturePurpose("accountEntry")
  /// That a device was taken off its account, signed by the one that took it off.
  static let accountRemoval = SignaturePurpose("accountRemoval")
  /// An approving device's word to the device it approved: the account's first device, which every entry leads back to.
  static let accountRoot = SignaturePurpose("accountRoot")
}

/// A device let into an account, signed by the device that approved it: the account's first device, the device, its name and
/// pairing key, and when. Every device checks each entry's signature back to the account's first device, so the server keeps the
/// list but can't add to it.
public struct AccountEntry: Codable, Equatable, Sendable {
  public let version: Int
  public let rootID: UUID
  public let deviceID: UUID
  public let name: String
  public let publicKey: Data
  public let approvedBy: UUID
  public let approvedAt: Int64
  /// Said of a task host only, as others may run it: so the server can't call it a Mac to those that weren't there.
  public let kind: ServerAccount.Device.Kind?

  public init(rootID: UUID, deviceID: UUID, name: String, publicKey: Data, approvedBy: UUID, approvedAt: Int64, kind: ServerAccount.Device.Kind = .mac) {
    version = 1
    self.rootID = rootID
    self.deviceID = deviceID
    self.name = name
    self.publicKey = publicKey
    self.approvedBy = approvedBy
    self.approvedAt = approvedAt
    self.kind = kind == .host ? .host : nil
  }

  public func signed(by approver: DeviceIdentity) throws -> SignedPayload {
    try approver.sign(payload: PairingCodec.encode(self), purpose: .accountEntry)
  }

  public static func open(_ signed: SignedPayload, approverKey: Data) throws -> AccountEntry {
    let entry = try PairingCodec.decode(Self.self, from: signed.verify(publicKey: approverKey, purpose: .accountEntry))
    guard entry.version == 1 else { throw PairingError.unsupportedVersion }
    guard entry.approvedBy != entry.deviceID else { throw PairingError.invalidData }
    return entry
  }
}

/// That a device was taken off its account: the others end what they have with it on a word one of them signed, never on the server's alone.
public struct AccountRemoval: Codable, Equatable, Sendable {
  public let version: Int
  public let rootID: UUID
  public let deviceID: UUID
  public let removedBy: UUID
  public let removedAt: Int64

  public init(rootID: UUID, deviceID: UUID, removedBy: UUID, removedAt: Int64) {
    version = 1
    self.rootID = rootID
    self.deviceID = deviceID
    self.removedBy = removedBy
    self.removedAt = removedAt
  }

  public func signed(by remover: DeviceIdentity) throws -> SignedPayload {
    try remover.sign(payload: PairingCodec.encode(self), purpose: .accountRemoval)
  }

  /// By whom it says it was, when that one may take devices off this account.
  public static func open(_ signed: SignedPayload, rootID: UUID, members: [UUID: AccountList.Member]) -> AccountRemoval? {
    guard let claimed = try? PairingCodec.decode(Self.self, from: signed.payload), claimed.version == 1, claimed.rootID == rootID,
          let remover = members[claimed.removedBy], remover.kind != .host,
          (try? signed.verify(publicKey: remover.publicKey, purpose: .accountRemoval)) != nil else { return nil }
    return claimed
  }
}

/// The account's first device as the approving device tells the device it approved, signed, so the server can't swap it: every
/// entry this device checks leads back to it.
public struct AccountRoot: Codable, Equatable, Sendable {
  public let version: Int
  public let rootID: UUID
  public let publicKey: Data
  /// The device it was told to, so it can't be passed on to another.
  public let deviceID: UUID
  /// Who was taken off the account, and which computers the approver knows: nobody one of the first let in counts unless it's among those.
  public let out: [UUID]?
  public let known: [UUID]?

  public init(rootID: UUID, publicKey: Data, deviceID: UUID, out: [UUID] = [], known: [UUID] = []) {
    version = 1
    self.rootID = rootID
    self.publicKey = publicKey
    self.deviceID = deviceID
    self.out = out.isEmpty ? nil : out
    self.known = out.isEmpty ? nil : known
  }

  public func signed(by approver: DeviceIdentity) throws -> SignedPayload {
    try approver.sign(payload: PairingCodec.encode(self), purpose: .accountRoot)
  }

  public static func open(_ signed: SignedPayload, approverKey: Data) throws -> AccountRoot {
    let root = try PairingCodec.decode(Self.self, from: signed.verify(publicKey: approverKey, purpose: .accountRoot))
    guard root.version == 1 else { throw PairingError.unsupportedVersion }
    return root
  }
}

/// Which devices an account's list lets in, as this device checks it: each entry signed by a device already in, back to the
/// account's first device, whose key this device learned where the server couldn't change it; and each phone a Mac in the list
/// lets in with a current note. An entry the server made up, or one under another first device, counts for nothing.
public enum AccountList {
  public struct Member: Equatable, Sendable {
    public let id: UUID
    /// As the device that let it in named it; empty for the first device, whose name no entry carries.
    public let name: String
    public let publicKey: Data
    public let kind: ServerAccount.Device.Kind
    /// The device that let it in; none for the first device.
    public let approvedBy: UUID?
    /// When it was let in; 0 for the first device, unless it was taken off and let in again.
    public fileprivate(set) var since: Int64 = 0
  }

  /// `ring` says who was taken off: one that was can still sign, and the server can show what it signs, so nobody it let in counts but those
  /// this device knew already.
  public static func verify(rootID: UUID, rootKey: Data, entries: [SignedPayload], now: Int64, ring: MemoRing? = nil) -> [UUID: Member] {
    func counts(_ device: UUID, by member: UUID) -> Bool {
      ring.map { !$0.isOut(member, in: rootID) || $0.lets(device, in: rootID) } ?? true
    }
    var members = [rootID: Member(id: rootID, name: "", publicKey: rootKey, kind: .mac, approvedBy: nil)]
    var left = entries
    var grew = true
    while grew, !left.isEmpty {
      grew = false
      left.removeAll { signed in
        if let claimed = try? PairingCodec.decode(AccountEntry.self, from: signed.payload), let approver = members[claimed.approvedBy] {
          guard approver.kind != .host, let entry = try? AccountEntry.open(signed, approverKey: approver.publicKey), entry.rootID == rootID,
                counts(entry.deviceID, by: approver.id) else { return true }
          if let known = members[entry.deviceID] {
            members[entry.deviceID]?.since = known.publicKey == entry.publicKey ? max(known.since, entry.approvedAt) : known.since
            return true
          }
          members[entry.deviceID] = Member(id: entry.deviceID, name: entry.name, publicKey: entry.publicKey, kind: entry.kind ?? .mac,
                                           approvedBy: entry.approvedBy, since: entry.approvedAt)
          grew = true
          return true
        }
        if let claimed = try? PairingCodec.decode(ServerMember.self, from: signed.payload), let mac = members[claimed.macID], mac.kind == .mac {
          guard let note = try? ServerMember.open(signed, macPublicKey: mac.publicKey), note.expiresAt > now,
                members[note.phoneID] == nil, counts(note.phoneID, by: mac.id) else { return true }
          members[note.phoneID] = Member(id: note.phoneID, name: note.phoneName, publicKey: note.phonePublicKey, kind: .phone, approvedBy: note.macID,
                                         since: note.issuedAt)
          grew = true
          return true
        }
        return false
      }
    }
    return members
  }
}

/// One step of comparing six digits between a device asking to join an account and a device of that account. The approver starts
/// with its key; the asker commits to a nonce; the approver sends its nonce; the asker reveals its own. The digits come from both
/// keys and both nonces, and the asker commits before it hears the approver's nonce, so a server in the middle can't pick keys
/// that show the same digits on both screens, but for a one-in-a-million guess each time. Each side's person confirms its own
/// screen: the asker's says the digits match, then the approver's types what the asker shows, and the approver tells the asker the
/// account's first device, signed.
public enum ApprovalStep: Codable, Equatable, Sendable {
  /// The approver's key, and its name for the asking device to show.
  case start(publicKey: Data, name: String)
  case commit(Data)
  case nonce(Data)
  case reveal(Data)
  /// The asker's person said the digits match.
  case confirmed
  case approved(SignedPayload)

  private enum Field: String, CodingKey {
    case step, publicKey, name, value, root
  }

  public init(from decoder: any Decoder) throws {
    let values = try decoder.container(keyedBy: Field.self)
    switch try values.decode(String.self, forKey: .step) {
    case "start": self = try .start(publicKey: values.decode(Data.self, forKey: .publicKey), name: values.decode(String.self, forKey: .name))
    case "commit": self = try .commit(values.decode(Data.self, forKey: .value))
    case "nonce": self = try .nonce(values.decode(Data.self, forKey: .value))
    case "reveal": self = try .reveal(values.decode(Data.self, forKey: .value))
    case "confirmed": self = .confirmed
    case "approved": self = try .approved(values.decode(SignedPayload.self, forKey: .root))
    default: throw PairingError.invalidData
    }
  }

  public func encode(to encoder: any Encoder) throws {
    var values = encoder.container(keyedBy: Field.self)
    switch self {
    case let .start(publicKey, name):
      try values.encode("start", forKey: .step)
      try values.encode(publicKey, forKey: .publicKey)
      try values.encode(name, forKey: .name)
    case let .commit(value):
      try values.encode("commit", forKey: .step)
      try values.encode(value, forKey: .value)
    case let .nonce(value):
      try values.encode("nonce", forKey: .step)
      try values.encode(value, forKey: .value)
    case let .reveal(value):
      try values.encode("reveal", forKey: .step)
      try values.encode(value, forKey: .value)
    case .confirmed:
      try values.encode("confirmed", forKey: .step)
    case let .approved(root):
      try values.encode("approved", forKey: .step)
      try values.encode(root, forKey: .root)
    }
  }

  public func document() throws -> Data {
    try JSONEncoder().encode(self)
  }

  public static func read(_ document: Data) -> ApprovalStep? {
    try? JSONDecoder().decode(Self.self, from: document)
  }

  public static func nonce() -> Data {
    Data(SymmetricKey(size: .bits256).withUnsafeBytes { Array($0) })
  }

  /// What the asker sends first: its nonce bound to both keys, so it can't change the nonce once it hears the approver's.
  public static func commitment(askerNonce: Data, askerKey: Data, approverKey: Data) -> Data {
    Data(HMAC<SHA256>.authenticationCode(for: Data("Shifting.approval.v1.commit\n".utf8) + askerKey + approverKey, using: SymmetricKey(data: askerNonce)))
  }

  /// The six digits both screens show, others for a task host: what the approver takes for a Mac then isn't one.
  public static func digits(approverNonce: Data, askerNonce: Data, approverKey: Data, askerKey: Data, askerKind: ServerAccount.Device.Kind) -> String {
    let message = Data("Shifting.approval.v1.\(askerKind == .host ? "host" : "code")\n".utf8) + approverKey + askerKey
    let code = Data(HMAC<SHA256>.authenticationCode(for: message, using: SymmetricKey(data: approverNonce + askerNonce)))
    let value = code.prefix(4).reduce(UInt32(0)) { $0 << 8 | UInt32($1) } % 1_000_000
    return String(format: "%06d", value)
  }
}

/// A task host's grant to a phone of its account, passed in an exchange: what a paired Mac's grant is to its phone. The phone takes
/// it only from a host its account's list lets in.
public struct HostGrant: Codable, Equatable, Sendable {
  public let grant: SignedPayload

  public init(grant: SignedPayload) {
    self.grant = grant
  }

  public func document() throws -> Data {
    try JSONEncoder().encode(self)
  }

  public static func read(_ document: Data) -> HostGrant? {
    try? JSONDecoder().decode(Self.self, from: document)
  }
}

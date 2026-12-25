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
  /// An approving device's word to the device it approved: the account's first device, which every entry leads back to.
  static let accountRoot = SignaturePurpose("accountRoot")
  /// Its word on who's in that account by then.
  static let accountBook = SignaturePurpose("accountBook")
}

/// A device let into an account, signed by the device that approved it: the account's first device, the device, its name and
/// pairing key, and when. The server keeps the list, by which apps from before the account's book count its devices. Whoever goes by the book
/// passes over it: it doesn't say who was taken off.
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

/// The account's first device as the approving device tells the device it approved, signed, so the server can't swap it: all that a device hears
/// where the server keeps no book of the account, or the approving one doesn't know of any.
public struct AccountRoot: Codable, Equatable, Sendable {
  public let version: Int
  public let rootID: UUID
  public let publicKey: Data
  /// The device it was told to, so it can't be passed on to another.
  public let deviceID: UUID

  public init(rootID: UUID, publicKey: Data, deviceID: UUID) {
    version = 1
    self.rootID = rootID
    self.publicKey = publicKey
    self.deviceID = deviceID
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

/// The account's book and its first device as the approving device tells the device it approved, signed: who's in, whatever the server says next. It
/// holds for this comparison of theirs only, so none from an earlier time does.
public struct ToldBook: Codable, Equatable, Sendable {
  public let version: Int
  public let deviceID: UUID
  /// See `ApprovalStep.comparison`.
  public let comparison: Data
  public let root: ServerLink.Root
  public let book: AccountBook

  public init(deviceID: UUID, comparison: Data, root: ServerLink.Root, book: AccountBook) {
    version = 1
    self.deviceID = deviceID
    self.comparison = comparison
    self.root = root
    self.book = book.forAnother
  }

  public func signed(by approver: DeviceIdentity) throws -> SignedPayload {
    try approver.sign(payload: PairingCodec.encode(self), purpose: .accountBook)
  }

  /// What it tells `own`, when it's from that approver and from this comparison.
  public static func open(_ signed: SignedPayload, own: DevicePublicIdentity, approver: DevicePublicIdentity, comparison: Data) -> ToldBook? {
    guard let told = try? PairingCodec.decode(Self.self, from: signed.verify(publicKey: approver.publicKey, purpose: .accountBook), maximumBytes: ServerFrame.maximumExchangeBytes),
          told.version == 1, told.deviceID == own.id, told.comparison == comparison, told.book.isFor(own, from: approver) else { return nil }
    return told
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
  /// Who's in the account, before the server lets the asker in.
  case book(SignedPayload)
  /// The account's first device alone.
  case approved(SignedPayload)

  private enum Field: String, CodingKey {
    case step, publicKey, name, value, book, root
  }

  public init(from decoder: any Decoder) throws {
    let values = try decoder.container(keyedBy: Field.self)
    /// As long as a nonce is: an HMAC takes a longer key, or one that ends in zeros, for another one, and one commitment would open to several nonces.
    func value() throws -> Data {
      let value = try values.decode(Data.self, forKey: .value)
      guard value.count == 32 else { throw PairingError.invalidData }
      return value
    }
    switch try values.decode(String.self, forKey: .step) {
    case "start":
      self = try .start(publicKey: DevicePublicIdentity(id: UUID(), publicKey: values.decode(Data.self, forKey: .publicKey)).publicKey,
                        name: values.decode(String.self, forKey: .name))
    case "commit": self = try .commit(value())
    case "nonce": self = try .nonce(value())
    case "reveal": self = try .reveal(value())
    case "confirmed": self = .confirmed
    case "book": self = try .book(values.decode(SignedPayload.self, forKey: .book))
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
    case let .book(told):
      try values.encode("book", forKey: .step)
      try values.encode(told, forKey: .book)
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

  /// What stands for one comparison: it takes both nonces, so nothing that was said in another one fits.
  public static func comparison(approverNonce: Data, askerNonce: Data) -> Data {
    Data(HMAC<SHA256>.authenticationCode(for: Data("Shifting.approval.v1.comparison\n".utf8), using: SymmetricKey(data: approverNonce + askerNonce)))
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
/// it only from a host that its account's book has.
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

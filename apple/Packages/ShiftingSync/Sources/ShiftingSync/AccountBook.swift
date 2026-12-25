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
  /// A change of who's in an account, signed by the device that made it.
  static let accountChange = SignaturePurpose("accountChange")
}

/// One change of who's in a person's account, signed by a device that was in before it: a device was let in, or some were taken off. A later
/// version may add others, which this one counts without knowing what they do, so what takes a device off has to stay as it is here.
public struct AccountChange: Codable, Equatable, Sendable {
  public struct Device: Codable, Equatable, Sendable {
    public let id: UUID
    public let name: String
    public let publicKey: Data
    public let kind: ServerAccount.Device.Kind

    /// So short that a whole book still fits in what a device can tell another at once.
    private static let mostNameBytes = 60

    public init(id: UUID, name: String, publicKey: Data, kind: ServerAccount.Device.Kind) {
      self.id = id
      var name = String(String.UnicodeScalarView(name.unicodeScalars.filter(Self.isPlain)))
      while name.utf8.count > Self.mostNameBytes {
        name.removeLast()
      }
      self.name = name
      self.publicKey = publicKey
      self.kind = kind
    }

    /// Written the way that every version of every system reads the same.
    var isValid: Bool {
      name.utf8.count <= Self.mostNameBytes && name.unicodeScalars.allSatisfy(Self.isPlain)
        && (try? P256.Signing.PublicKey(derRepresentation: publicKey).derRepresentation) == publicKey
    }

    private static func isPlain(_ scalar: Unicode.Scalar) -> Bool {
      scalar.value >= 32
    }
  }

  /// What a change does.
  public enum Step: Codable, Equatable, Sendable {
    /// For a phone, by each computer it's paired with.
    case letIn(Device)
    case takeOff([UUID])
    /// A phone that this computer is no longer paired with. It stays in while another one still is.
    case unpair(UUID)
  }

  public let version: Int
  /// The book's head before it, so it counts at that one place.
  public let previous: Data
  public let madeBy: UUID
  /// One of these three.
  public let letIn: Device?
  public let takenOff: [UUID]?
  public let unpaired: UUID?

  init(_ step: Step, previous: Data, madeBy: UUID) {
    version = 1
    self.previous = previous
    self.madeBy = madeBy
    var (letIn, takenOff, unpaired): (Device?, [UUID]?, UUID?)
    switch step {
    case let .letIn(device): letIn = device
    case let .takeOff(ids): takenOff = ids
    case let .unpair(phone): unpaired = phone
    }
    (self.letIn, self.takenOff, self.unpaired) = (letIn, takenOff, unpaired)
  }

  /// What it does; nil for one of a later version, and for one that does several things, which no device makes: behind the one that shows it could
  /// hide another.
  public var step: Step? {
    switch (letIn, takenOff, unpaired) {
    case let (device?, nil, nil): .letIn(device)
    case let (nil, ids?, nil): .takeOff(ids)
    case let (nil, nil, phone?): .unpair(phone)
    default: nil
    }
  }
}

/// A change as the server keeps it and hands it on, without reading it: what a device signed, and the signature. Any bytes will do, as whatever
/// comes next in a book counts there.
public struct SignedChange: Codable, Equatable, Sendable {
  public let payload: Data
  public let signature: Data

  public init(payload: Data, signature: Data) {
    self.payload = payload
    self.signature = signature
  }
}

/// Who's in a person's account, as each of their devices knows it: the first device, and every change since, one after the other. The server
/// keeps the changes in order and hands them on, but can't make one, leave one out or put them in another order: so devices whose books have the
/// same head know the same others, and one that was taken off can never say anything about an earlier time.
public struct AccountBook: Codable, Equatable, Sendable {
  public struct Member: Codable, Equatable, Sendable {
    public let device: AccountChange.Device
    /// The device that let it in, none for the first one. For a phone each computer it's paired with, and it goes with the last of them.
    public fileprivate(set) var by: [UUID]

    public var id: UUID {
      device.id
    }
  }

  /// Made up by the account's first device, so an account that starts over has another book.
  public let id: UUID
  /// How many changes there were, and what stands for all of them in this order: a SHA-256 of the one before, the last change and its signature.
  public private(set) var number = 0
  private var chain: Data
  /// The last change by which someone went. Whoever did may know every key from before it.
  public private(set) var round = 0
  public private(set) var members: [Member]
  /// The last ones that another device took off, for a device that wasn't in then: also those that were let in again since, as whoever did may be
  /// a thief, and goes with them unnamed.
  public private(set) var gone: [UUID] = []
  /// The heads before the last changes, so another device's word from then can be checked, and those changes, for a server that lost them.
  private var heads: [Data] = []
  public private(set) var recent: [SignedChange] = []
  /// What stands for who's in and who went, and for all of the book: a SHA-256 of that and of every change. So one that names somebody else has
  /// another head, whoever told it. Neither is told or kept: each device works them out.
  private var roll = Data()
  public private(set) var head = Data()

  /// As many as one device can tell another of at once.
  static let mostMembers = 20
  private static let mostOfAPhone = 4
  private static let mostGone = 64
  static let mostRecent = 64
  private static let mostRecentBytes = 64 * 1024
  /// Far more than ever come, and far from where a number ends.
  static let mostChanges = 1 << 40

  /// `gone` are those that its person took off an account before: a device that this one lets in may still go by one of them.
  public init(first device: AccountChange.Device, id: UUID = UUID(), gone: [UUID] = []) {
    self.id = id
    self.gone = gone.suffix(Self.mostGone)
    chain = Self.sha256(Data(id.uuidString.lowercased().utf8) + device.publicKey)
    members = [Member(device: device, by: [])]
    conclude()
  }

  private enum CodingKeys: CodingKey {
    case id, number, chain, round, members, gone, heads, recent
  }

  public init(from decoder: any Decoder) throws {
    let values = try decoder.container(keyedBy: CodingKeys.self)
    id = try values.decode(UUID.self, forKey: .id)
    number = try values.decode(Int.self, forKey: .number)
    chain = try values.decode(Data.self, forKey: .chain)
    round = try values.decode(Int.self, forKey: .round)
    members = try values.decode([Member].self, forKey: .members)
    gone = try values.decode([UUID].self, forKey: .gone)
    heads = try values.decode([Data].self, forKey: .heads)
    recent = try values.decode([SignedChange].self, forKey: .recent)
    conclude()
  }

  private struct Roll: Encodable {
    let round: Int
    let members: [Member]
    let gone: [UUID]
  }

  /// Works out the head; who's in only when that changed, as whoever runs the server can send any number of changes that say nothing.
  private mutating func conclude(isNews: Bool = true) {
    if isNews {
      roll = Self.sha256((try? PairingCodec.encode(Roll(round: round, members: members, gone: gone))) ?? Data())
    }
    head = Self.sha256(chain + Data("\(number)\n".utf8) + roll)
  }

  /// It takes no more devices.
  public var isFull: Bool {
    members.count >= Self.mostMembers
  }

  public func member(_ id: UUID) -> Member? {
    members.first { $0.id == id }
  }

  public func has(_ device: AccountChange.Device) -> Bool {
    member(device.id)?.device.publicKey == device.publicKey
  }

  /// Whether something changes when `other` lets this device in. The first to come with an ID keeps it. A task host, which others may run, lets
  /// nobody in.
  public func takes(_ device: AccountChange.Device, by other: UUID) -> Bool {
    guard device.isValid, let kind = member(other)?.device.kind, kind != .host, kind != .phone || device.kind != .phone else { return false }
    guard let known = member(device.id) else { return !isFull }
    return device.kind == .phone && known.device.kind == .phone && has(device) && known.by.count < Self.mostOfAPhone && !known.by.contains(other)
  }

  /// Takes what the server says comes next, and says what it did. One that can't be read, or that no device in the account made for this place,
  /// counts all the same, for nothing: so nobody can leave the book where nothing fits any more.
  @discardableResult
  public mutating func follow(_ signed: SignedChange) -> AccountChange? {
    let made = made(signed)
    heads = (heads + [head]).suffix(Self.mostRecent)
    recent = (recent + [signed]).suffix(Self.mostRecent)
    while recent.reduce(0, { $0 + $1.payload.count + $1.signature.count }) > Self.mostRecentBytes {
      recent.removeFirst()
    }
    (number, chain) = (number + 1, Self.sha256(chain + Self.sha256(signed.payload) + Self.sha256(signed.signature)))
    defer { conclude(isNews: made != nil) }
    guard let made else { return nil }
    let before = members.count
    switch made.step {
    case let .letIn(device) where takes(device, by: made.madeBy):
      if let index = members.firstIndex(where: { $0.id == device.id }) {
        members[index].by.append(made.madeBy)
      } else {
        members.append(Member(device: device, by: [made.madeBy]))
      }
    case let .takeOff(off):
      // A computer whose person signs it out goes by itself. One that isn't in may be about to come in by a device that hasn't heard of this, so
      // it's remembered too, while there's room for it.
      let went = members.filter { off.contains($0.id) && ($0.id != made.madeBy || $0.device.kind == .phone) }.map(\.id)
      gone = (off.filter { member($0) == nil && !gone.contains($0) } + gone.filter { !went.contains($0) } + went).suffix(Self.mostGone)
      members.removeAll { off.contains($0.id) }
      leave { off.contains($1) }
    case let .unpair(phone):
      leave { $0 == phone && $1 == made.madeBy }
    default: break
    }
    if members.count < before {
      round = number
    }
    return made
  }

  /// Phones are no longer paired with these computers, and go with the last of theirs.
  private mutating func leave(_ isOver: (_ phone: UUID, _ computer: UUID) -> Bool) {
    members = members.compactMap { one in
      guard one.device.kind == .phone else { return one }
      var phone = one
      phone.by.removeAll { isOver(one.id, $0) }
      return phone.by.isEmpty ? nil : phone
    }
  }

  /// The change in it, when a device that's in made it for this place. Only the one way to write it counts, so that every device reads the same.
  private func made(_ signed: SignedChange) -> AccountChange? {
    guard let change = try? PairingCodec.decode(AccountChange.self, from: signed.payload), change.version == 1, change.previous == head, change.step != nil,
          let maker = member(change.madeBy)?.device, maker.kind != .host,
          (try? P256.Signing.ECDSASignature(derRepresentation: signed.signature).derRepresentation) == signed.signature,
          (try? SignedPayload(payload: signed.payload, signature: signed.signature).verify(publicKey: maker.publicKey, purpose: .accountChange)) != nil else { return nil }
    return change
  }

  /// This step as the next change, signed by a device that's in.
  public func change(_ step: AccountChange.Step, by device: DeviceIdentity) throws -> SignedChange {
    let signed = try device.sign(payload: PairingCodec.encode(AccountChange(step, previous: head, madeBy: device.id)), purpose: .accountChange)
    return SignedChange(payload: signed.payload, signature: signed.signature)
  }

  /// The head after that many changes; nil when they're still to come, or were too long ago.
  public func head(at number: Int) -> Data? {
    if number == self.number {
      return head
    }
    let index = number - (self.number - heads.count)
    return heads.indices.contains(index) ? heads[index] : nil
  }

  /// Whether it's that one some changes later. Whoever runs the server can give two devices different changes, and neither book goes on from the
  /// other then.
  public func goesOn(from earlier: AccountBook) -> Bool {
    id == earlier.id && head(at: earlier.number) == earlier.head
  }

  /// What another device needs to go on from here.
  public var forAnother: AccountBook {
    var book = self
    book.recent = []
    return book
  }

  /// Whether it can be one that another device told: this device is in it by its own key, as is the one that told it.
  public func isFor(_ device: DevicePublicIdentity, from other: DevicePublicIdentity) -> Bool {
    recent.isEmpty && gone.count <= Self.mostGone && (0 ..< Self.mostChanges).contains(number) && (0 ... number).contains(round)
      && heads.count <= min(number, Self.mostRecent) && (heads + [chain]).allSatisfy { $0.count == 32 }
      && members.count <= Self.mostMembers && Set(members.map(\.id)).count == members.count
      && members.allSatisfy { $0.device.isValid && $0.by.count <= Self.mostOfAPhone }
      && [device, other].allSatisfy { member($0.id)?.device.publicKey == $0.publicKey }
  }

  private static func sha256(_ data: Data) -> Data {
    Data(SHA256.hash(data: data))
  }
}

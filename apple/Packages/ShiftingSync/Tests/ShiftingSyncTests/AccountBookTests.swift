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
@testable import ShiftingSync
import Testing

private func device(_ identity: DeviceIdentity, _ name: String = "Mac", kind: ServerAccount.Device.Kind = .mac) throws -> AccountChange.Device {
  try .init(id: identity.id, name: name, publicKey: identity.publicIdentity.publicKey, kind: kind)
}

/// A change as whoever has a key can write one, whatever it says.
private func made(_ json: String, by signer: DeviceIdentity, as purpose: SignaturePurpose = .accountChange) throws -> SignedChange {
  let signed = try signer.sign(payload: Data(json.utf8), purpose: purpose)
  return .init(payload: signed.payload, signature: signed.signature)
}

private func text(_ change: SignedChange) -> String {
  String(decoding: change.payload, as: UTF8.self)
}

private let (studio, travel, old, phone, stranger) = (DeviceIdentity(), DeviceIdentity(), DeviceIdentity(), DeviceIdentity(), DeviceIdentity())

@Test func aBookKnowsWhoIsInByWhom() throws {
  var book = try AccountBook(first: device(studio, "Studio Mac"))
  #expect(book.number == 0 && book.members.map(\.id) == [studio.id] && book.members[0].by.isEmpty && book.head.count == 32)
  // Each account has a book of its own, also with the same first device.
  #expect(try AccountBook(first: device(studio, "Studio Mac")).head != book.head)
  for (new, by) in [(travel, studio), (old, travel)] {
    try book.follow(book.change(.letIn(device(new)), by: by))
  }
  #expect(book.number == 2 && book.members.map(\.by) == [[], [studio.id], [travel.id]] && book.round == 0 && book.gone.isEmpty)
  // Whom it let in stays. One that isn't in is remembered too: somebody who hasn't heard of this may just be letting it in.
  #expect(try book.follow(book.change(.takeOff([travel.id, stranger.id]), by: studio))?.step == .takeOff([travel.id, stranger.id]))
  #expect(book.members.map(\.id) == [studio.id, old.id] && book.round == 3 && book.gone == [stranger.id, travel.id])
  // Let in again it's remembered all the same, and the first one can go too.
  try book.follow(book.change(.letIn(device(travel)), by: old))
  try book.follow(book.change(.takeOff([studio.id]), by: travel))
  #expect(book.members.map(\.id) == [old.id, travel.id] && book.gone == [stranger.id, travel.id, studio.id] && book.round == 5)
  // One whose person signs it out wasn't taken off, though what it knows is a reason for new keys too.
  try book.follow(book.change(.takeOff([travel.id]), by: travel))
  #expect(book.members.map(\.id) == [old.id] && book.gone == [stranger.id, travel.id, studio.id] && book.round == 6)
  // However many are named that never were in, whoever was in isn't forgotten for them.
  let others = (0 ..< 90).map { _ in UUID() }
  try book.follow(book.change(.takeOff(others + [studio.id]), by: old))
  #expect(book.gone == others.suffix(61) + [stranger.id, travel.id, studio.id] && book.round == 6)
}

/// Whoever has a stolen device, or runs the server, can put anything where the next change should be. It counts there, so the next one fits,
/// and changes nothing.
@Test func onlyADeviceThatIsInChangesTheBook() throws {
  let cloud = DeviceIdentity()
  var book = try AccountBook(first: device(studio))
  try book.follow(book.change(.letIn(device(travel)), by: studio))
  try book.follow(book.change(.letIn(device(cloud, "Cloud host", kind: .host)), by: studio))
  let good = try book.change(.takeOff([travel.id]), by: studio), inside = text(good)
  let earlier = book
  try book.follow(book.change(.letIn(device(old)), by: studio))
  let members = book.members
  func now(_ json: String) -> String {
    json.replacingOccurrences(of: earlier.head.base64EncodedString(), with: book.head.base64EncodedString())
  }
  var flipped = good.signature
  flipped[flipped.count - 1] ^= 1
  let bad: [() throws -> SignedChange] = [
    // One for an earlier place, and one that no device in the account signed, or not as a change.
    { good }, { try made(now(inside), by: stranger) }, { try made(now(inside), by: travel) }, { try made(now(inside), by: studio, as: .memoKeys) },
    { try book.change(.letIn(device(stranger)), by: stranger) }, { try book.change(.takeOff([studio.id]), by: cloud) },
    // Right but for how it's written: with another field, in another order, with one said twice, or as a later version.
    { try made(now(inside).replacingOccurrences(of: #""version":1"#, with: #""version":1,"why":"sold""#), by: studio) },
    { try made(now(inside).replacingOccurrences(of: #","version":1"#, with: "").replacingOccurrences(of: "{", with: #"{"version":1,"#), by: studio) },
    { try made(now(inside).replacingOccurrences(of: #""version":1"#, with: #""version":1,"version":1"#), by: studio) },
    { try made(now(inside).replacingOccurrences(of: #""version":1"#, with: #""version":2"#), by: studio) },
    { try .init(payload: made(now(inside), by: studio).payload, signature: flipped) }, { .init(payload: good.payload, signature: Data()) },
    { .init(payload: Data(), signature: Data()) }, { .init(payload: Data([0xFF, 0]), signature: Data(count: 4096)) },
    // One that takes a device off and lets another in, which whoever looks for new ones by their number wouldn't see; and one that does nothing.
    { try made(now(inside).replacingOccurrences(of: #""madeBy""#, with: #""letIn":\#(String(decoding: PairingCodec.encode(device(stranger)), as: UTF8.self)),"madeBy""#), by: studio) },
    { try made(now(inside).replacingOccurrences(of: #","takenOff":["\#(travel.id.uuidString)"]"#, with: ""), by: studio) },
  ]
  for (index, next) in bad.enumerated() {
    let (number, head) = (book.number, book.head)
    #expect(try book.follow(next()) == nil, "\(index)")
    #expect(book.number == number + 1 && book.head != head && book.members == members, "\(index)")
  }
  #expect(try !book.takes(device(stranger), by: cloud.id) && !book.takes(device(stranger), by: stranger.id) && book.takes(device(stranger), by: travel.id))
  #expect(try book.follow(made(now(inside), by: studio))?.takenOff == [travel.id])
  #expect(book.members.map(\.id) == [studio.id, cloud.id, old.id])
}

/// Two devices whose books have the same head know the same, whatever the server told each: so one that was told something else is found out.
@Test func booksWithTheSameHeadAreTheSame() throws {
  var book = try AccountBook(first: device(studio))
  try book.follow(book.change(.letIn(device(travel)), by: studio))
  let removal = try book.change(.takeOff([travel.id]), by: studio)
  var flipped = removal.signature
  flipped[flipped.count - 1] ^= 1
  var (told, lied, missed) = (book, book, book)
  told.follow(removal)
  // The same words, but the signature doesn't hold: for this one the Travel Mac stays in.
  lied.follow(.init(payload: removal.payload, signature: flipped))
  missed.follow(.init(payload: Data(), signature: Data()))
  #expect(told.member(travel.id) == nil && lied.member(travel.id) != nil && told.head != lied.head && told.head != missed.head)
  for step in try [AccountChange.Step.letIn(device(old)), .takeOff([old.id])] {
    let next = try told.change(step, by: studio)
    told.follow(next)
    lied.follow(next)
    missed.follow(next)
    #expect(Set([told, lied, missed].map(\.head)).count == 3 && lied.members == missed.members && lied.members.count == 2)
  }
  // Whoever tells the whole book can put another key, name or device in it, or leave out who's gone. It has another head then, at once.
  let whole = try String(decoding: PairingCodec.encode(told.forAnother), as: UTF8.self)
  let (key, other) = try (studio.publicIdentity.publicKey.base64EncodedString(), stranger.publicIdentity.publicKey.base64EncodedString())
  for (from, to) in [("", ""), (key.replacingOccurrences(of: "/", with: "\\/"), other.replacingOccurrences(of: "/", with: "\\/")), (key, other), (#""name":"Mac""#, #""name":"Mac mini""#),
                     (#""gone":["\#(travel.id.uuidString)"]"#, #""gone":[]"#), (#""round":\#(told.round)"#, #""round":0"#), (#""number":\#(told.number)"#, #""number":\#(told.number + 1)"#)]
    where from.isEmpty || whole.contains(from)
  {
    let read = try JSONDecoder().decode(AccountBook.self, from: Data((from.isEmpty ? whole : whole.replacingOccurrences(of: from, with: to)).utf8))
    #expect((read.head == told.head) == from.isEmpty, "\(from)")
  }
}

/// Whoever runs the server can tell two devices different things. Neither of their books goes on from the other's then.
@Test func aBookGoesOnFromWhatADeviceKnew() throws {
  var book = try AccountBook(first: device(studio))
  try book.follow(book.change(.letIn(device(travel)), by: studio))
  let earlier = book
  #expect(try book.goesOn(from: earlier) && !AccountBook(first: device(studio)).goesOn(from: earlier))
  var other = book
  try other.follow(other.change(.letIn(device(old)), by: travel))
  try book.follow(book.change(.takeOff([travel.id]), by: studio))
  #expect(book.forAnother.goesOn(from: earlier) && other.goesOn(from: earlier) && !earlier.goesOn(from: book) && !book.goesOn(from: other) && !other.goesOn(from: book))
}

@Test func aPhoneIsInWhileAComputerHasIt() throws {
  let iPhone = try device(phone, "iPhone", kind: .phone)
  var book = try AccountBook(first: device(studio))
  try book.follow(book.change(.letIn(device(travel)), by: studio))
  try book.follow(book.change(.letIn(device(old)), by: studio))
  for mac in [studio, travel] {
    #expect(book.takes(iPhone, by: mac.id))
    try book.follow(book.change(.letIn(iPhone), by: mac))
    #expect(!book.takes(iPhone, by: mac.id))
  }
  #expect(book.member(phone.id)?.by == [studio.id, travel.id] && book.members.count == 4)
  // Only the one that says so is no longer paired with it.
  try book.follow(book.change(.unpair(phone.id), by: old))
  try book.follow(book.change(.unpair(phone.id), by: studio))
  #expect(book.member(phone.id)?.by == [travel.id] && book.round == 0)
  try book.follow(book.change(.letIn(iPhone), by: old))
  // It goes with the last of them, which isn't the same as being taken off.
  try book.follow(book.change(.takeOff([travel.id]), by: studio))
  #expect(book.member(phone.id)?.by == [old.id] && book.round == book.number)
  try book.follow(book.change(.unpair(phone.id), by: old))
  #expect(book.member(phone.id) == nil && book.round == book.number && book.gone == [travel.id])
  // A computer stays when the phone that let it in goes, and a phone lets no phone in.
  try book.follow(book.change(.letIn(iPhone), by: old))
  try book.follow(book.change(.letIn(device(travel)), by: phone))
  #expect(try !book.takes(device(stranger, kind: .phone), by: phone.id))
  try book.follow(book.change(.letIn(device(stranger, kind: .phone)), by: phone))
  try book.follow(book.change(.takeOff([phone.id]), by: old))
  #expect(book.members.map(\.id) == [studio.id, old.id, travel.id] && book.gone == [travel.id, phone.id])
}

@Test func whoeverComesFirstWithAnIDKeepsIt() throws {
  let iPhone = try device(phone, kind: .phone), other = try stranger.publicIdentity.publicKey
  var book = try AccountBook(first: device(studio))
  try book.follow(book.change(.letIn(device(travel)), by: studio))
  try book.follow(book.change(.letIn(iPhone), by: studio))
  let members = book.members
  for one in [AccountChange.Device(id: phone.id, name: "", publicKey: other, kind: .phone), .init(id: phone.id, name: "", publicKey: iPhone.publicKey, kind: .mac),
              .init(id: studio.id, name: "", publicKey: other, kind: .mac)]
  {
    #expect(!book.takes(one, by: travel.id))
    try book.follow(book.change(.letIn(one), by: travel))
    #expect(book.members == members)
  }
}

@Test func aBookTakesOnlyWhatFitsInIt() throws {
  // A name is cut where a letter ends, and has nothing in it that a system may write in a way of its own.
  let named = try device(studio, "Jane’s\n" + String(repeating: "👩‍💻", count: 9))
  #expect(named.name == "Jane’s" + String(repeating: "👩‍💻", count: 4) && named.isValid)
  var book = AccountBook(first: named)
  for name in [String(repeating: "a", count: 61), #"a\u0000"#] {
    try book.follow(made(text(book.change(.letIn(device(old, "NAME")), by: studio)).replacingOccurrences(of: "NAME", with: name), by: studio))
  }
  try book.follow(book.change(.letIn(.init(id: old.id, name: "Mac", publicKey: Data(count: 91), kind: .mac)), by: studio))
  #expect(book.members.count == 1 && book.number == 3)

  let macs = (0 ..< AccountBook.mostMembers).map { _ in DeviceIdentity() }
  for mac in macs {
    try book.follow(book.change(.letIn(device(mac)), by: studio))
  }
  #expect(book.isFull && book.members.count == AccountBook.mostMembers && book.member(macs.last?.id ?? UUID()) == nil)
  // As many computers as count for one phone.
  try book.follow(book.change(.takeOff([macs[18].id]), by: studio))
  for mac in macs.prefix(6) {
    try book.follow(book.change(.letIn(device(phone, kind: .phone)), by: mac))
  }
  #expect(book.member(phone.id)?.by == macs.prefix(4).map(\.id) && book.isFull)
}

@Test func aBookKeepsItsLastChanges() throws {
  var book = try AccountBook(first: device(studio)), heads = [book.head]
  for _ in 0 ..< 100 {
    try book.follow(book.change(.unpair(UUID()), by: studio))
    heads.append(book.head)
  }
  #expect(book.recent.count == AccountBook.mostRecent && (36 ... 100).allSatisfy { book.head(at: $0) == heads[$0] })
  #expect([-1, 0, 35, 101, .max].allSatisfy { book.head(at: $0) == nil })
  // The largest ones that a server takes push out the others.
  for _ in 0 ..< 64 {
    book.follow(.init(payload: Data(count: 4096), signature: Data(count: 80)))
  }
  #expect(book.recent.count == 15 && book.number == 164 && book.head(at: 100) == heads[100])
  // So does a signature of any length, which no server passes on.
  book.follow(.init(payload: Data(), signature: Data(count: 200_000)))
  #expect(book.recent.isEmpty && book.number == 165 && book.head(at: 101) != nil)

  // Whoever is told it goes on from there, and whoever tells it is in it, as is whoever it's for.
  try book.follow(book.change(.letIn(device(travel)), by: studio))
  var told = book.forAnother
  let (here, there) = try (studio.publicIdentity, travel.publicIdentity)
  #expect(told.recent.isEmpty && told.head == book.head && told.isFor(there, from: here) && !book.isFor(there, from: here))
  #expect(try !told.isFor(stranger.publicIdentity, from: here) && !told.isFor(there, from: .init(id: studio.id, publicKey: there.publicKey)))
  try told.follow(book.change(.takeOff([studio.id]), by: travel))
  try book.follow(book.change(.takeOff([studio.id]), by: travel))
  // Each signature is another one, and so is each head.
  #expect(told.members == book.members && told.head != book.head)
}

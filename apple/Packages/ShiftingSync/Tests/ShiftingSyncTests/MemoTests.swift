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

private struct Sent: Decodable {
  struct Frame: Decodable {
    let id: UUID
    let sealed: Data
  }

  let frame: Frame
}

/// What the server's examples hold, sealed as the Mac seals it, opens here with the same key.
@Test func aMemosNoteOpensOnAnyOfItsPersonsDevices() throws {
  let examples = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../../../remote/protocol/examples/memo")
  let key = Data(0 ..< 32)
  for (name, words) in [("send", "Rotate the staging token on Monday 👍"), ("edit", "Rotate the staging token on Tuesday")] {
    let note = try JSONDecoder().decode(Sent.self, from: Data(contentsOf: examples.appendingPathComponent("\(name).json"))).frame
    let opened = try #require(Memo.open(note.sealed, as: .message, id: note.id, with: [Memo.newKey(), key]))
    #expect(try (JSONSerialization.jsonObject(with: opened) as? [String: Any])?["text"] as? String == words)
  }
}

@Test func aMemoOpensOnlyAsWhatWasSealed() throws {
  let (key, id) = (Memo.newKey(), UUID())
  let plain = Data("try 1  503".utf8)
  let sealed = try Memo.seal(plain, as: .file, id: id, with: key)
  #expect(sealed.count == plain.count + Memo.sealBytes && Memo.open(sealed, as: .file, id: id, with: [key]) == plain)
  #expect(try Memo.open(Memo.seal(Data(), as: .file, id: id, with: key), as: .file, id: id, with: [key]) == Data())
  // Not as something else, another one's, with other keys, cut short or changed.
  #expect(Memo.open(sealed, as: .small, id: id, with: [key]) == nil && Memo.open(sealed, as: .file, id: UUID(), with: [key]) == nil)
  #expect(Memo.open(sealed, as: .file, id: id, with: [Memo.newKey()]) == nil && Memo.open(sealed, as: .file, id: id, with: []) == nil)
  for index in [0, 1, 10, sealed.count - 1] {
    var changed = sealed
    changed[index] ^= 1
    #expect(Memo.open(changed, as: .file, id: id, with: [key]) == nil)
  }
  #expect(Memo.open(sealed.dropLast(), as: .file, id: id, with: [key]) == nil && Memo.open(Data(), as: .file, id: id, with: [key]) == nil)
}

/// One of a person's devices, or of whoever isn't.
private final class One {
  let identity = DeviceIdentity()
  let kind: ServerAccount.Device.Kind
  var ring = MemoRing()
  /// It hears nothing, and says nothing.
  var isAsleep = false

  init(_ kind: ServerAccount.Device.Kind = .mac) {
    self.kind = kind
    ring.own = identity.id
  }

  var id: UUID {
    identity.id
  }

  func device() throws -> AccountChange.Device {
    try .init(id: id, name: "Mac", publicKey: identity.publicIdentity.publicKey, kind: kind)
  }

  /// On a phone: its person paired it with these Macs, with each as often as said.
  func pair(_ macs: [(one: One, times: Int)], now: Int64 = Account.now) throws {
    try ring.pair(withMacs: Dictionary(uniqueKeysWithValues: macs.map { mac, times in
      try (mac.id, .init(key: mac.identity.publicIdentity.publicKey, ids: Self.pairings(times)))
    }), now: now)
  }

  /// The same on a Mac, with these iPhones.
  func pair(with phones: [(one: One, times: Int)]) throws {
    try ring.pair(with: phones.map { try ($0.one.device(), Self.pairings($0.times)) })
  }

  private static func pairings(_ times: Int) -> Set<UUID> {
    Set((0 ..< times).map { UUID(uuidString: String(format: "00000000-0000-4000-8000-%012d", $0)) ?? UUID() })
  }
}

/// A person's devices and a server that hands each change of their book to all of them. The Studio Mac let the others in: two Macs, a Cloud host,
/// and an iPhone that's paired with it.
private final class Account {
  let studio = One(), travel = One(), old = One(), cloud = One(.host), phone = One(.phone)
  /// What's true, whatever any of them was told.
  private(set) var book: AccountBook
  private(set) var changes: [SignedChange] = []
  private var told: [[UUID]: MemoKeys] = [:]
  static let now: Int64 = 1000
  static let question = UUID()

  init() throws {
    book = try AccountBook(first: studio.device())
    studio.ring.begin(book)
    try phone.pair([(studio, 1)])
    try studio.pair(with: [(phone, 1)])
    try [travel, old, cloud].forEach(letIn)
  }

  private var all: [One] {
    [studio, travel, old, cloud, phone]
  }

  /// The Studio Mac's person lets one in, which hears the book from it.
  func letIn(_ one: One) throws {
    try studio.ring.letIn(one.device())
    one.isAsleep = true
    try settle()
    one.isAsleep = false
    if let book = studio.ring.book {
      one.ring.begin(book.forAnother, by: studio.id, in: studio.id)
    }
    try settle()
  }

  func make(_ step: AccountChange.Step, by one: One) throws {
    let change = try book.change(step, by: one.identity)
    changes.append(change)
    book.follow(change)
  }

  /// What each device's person wants goes into the book, one after the other, and the devices tell each other what they know, until nobody has news.
  func settle() throws {
    var (isBusy, turns) = (true, 0)
    while isBusy {
      (isBusy, turns) = (false, turns + 1)
      // However full the room for keys is.
      try #require(turns < 40)
      for one in all where !one.isAsleep {
        hear(one)
        guard let step = one.ring.steps.first, one.ring.book?.member(one.id) != nil else { continue }
        try make(step, by: one)
        hear(one)
        isBusy = true
      }
      for one in all where !one.isAsleep {
        for other in all where other !== one && !other.isAsleep {
          isBusy = try tell(other, by: one) || isBusy
        }
      }
    }
  }

  func hear(_ one: One) {
    if let number = one.ring.book?.number {
      one.ring.follow(Array(changes.dropFirst(number)), after: number)
    }
  }

  /// False when it has nothing new to tell it.
  @discardableResult func tell(_ other: One, by one: One) throws -> Bool {
    guard let word = one.ring.word(for: other.id, from: one.id, question: Self.question), told[[one.id, other.id]]?.says(word) != true else { return false }
    told[[one.id, other.id]] = word
    let (from, to) = try (one.identity.publicIdentity, other.identity.publicIdentity)
    let opened = try MemoKeys.open(word.signed(by: one.identity), from: one.id, to: other.id, publicKey: from.publicKey)
    other.ring.take(opened, from: from, own: to, root: other.kind == .phone ? studio.id : nil, now: Self.now)
    return true
  }
}

private func keys(_ one: One) -> Set<Data> {
  Set(one.ring.keys.map(\.key))
}

/// Whether it can open whatever the others seal from now on.
private func opens(_ one: One, _ others: One...) -> Bool {
  others.contains { other in other.ring.seals.map(keys(one).contains) != false }
}

@Test func aPersonsDevicesEndUpWithEachOthersKeys() throws {
  let account = try Account()
  let all = [account.studio, account.travel, account.old, account.phone]
  for one in all {
    #expect(keys(one) == keys(account.studio) && one.ring.seals == account.studio.ring.seals && one.ring.keys.count { $0.round == 0 } == 4)
    #expect(all.filter { $0 !== one && !($0.kind == .phone && one.kind == .phone) }.allSatisfy { one.ring.hasAll($0.id) && one.ring.lets($0.id) })
  }
  // The Cloud host, which others may run, gets none and gives none.
  #expect(all.allSatisfy { !$0.ring.lets(account.cloud.id) } && keys(account.cloud).isDisjoint(with: keys(account.studio)))
  // Nor does it ask for its phones to be let in, which nobody would take from it.
  try account.cloud.pair(with: [(account.phone, 1), (One(.phone), 1)])
  #expect(account.cloud.ring.steps.isEmpty)
  // The iPhone has the whole book from the Mac it's paired with, and from no other device.
  #expect(account.phone.ring.book?.head == account.studio.ring.book?.head)
}

/// Whoever has a device that was taken off knows every key up to then, and none that comes later: not from the others, and not from one that
/// hasn't heard yet that it's out.
@Test func whoeverIsTakenOffGetsNoKeyMadeLater() throws {
  let account = try Account()
  let (studio, travel, old) = (account.studio, account.travel, account.old)
  let before = studio.ring.keys
  old.isAsleep = true
  studio.ring.takeOff([travel.id])
  // It's out here right then, with a new key that seals. Nobody gets that before the book has the removal.
  let sealing = try #require(studio.ring.seals)
  #expect(!studio.ring.lets(travel.id) && studio.ring.keys.count == before.count + 1 && !before.map(\.key).contains(sealing))
  #expect(studio.ring.word(for: old.id, from: studio.id)?.keys == nil && studio.ring.word(for: travel.id, from: studio.id)?.keys == nil)

  try account.settle()
  let round = try #require(studio.ring.book?.round)
  #expect(studio.ring.steps.isEmpty && round == account.changes.count && studio.ring.keys.contains(.init(key: sealing, round: round)))
  #expect(keys(account.phone) == keys(studio) && !opens(travel, studio, account.phone) && studio.ring.word(for: travel.id, from: studio.id) == nil)
  // The Old Mac isn't told while it may still pass it on.
  #expect(studio.ring.word(for: old.id, from: studio.id)?.keys == nil && old.ring.lets(travel.id))
  old.isAsleep = false
  try account.settle()
  #expect(keys(old) == keys(studio) && old.ring.seals == studio.ring.seals && !old.ring.lets(travel.id) && !opens(travel, studio, old))
  #expect(studio.ring.keys.count { $0.round == round } == 3 && Set(studio.ring.keys.filter { $0.round == round }.map(\.key)).isDisjoint(with: keys(travel)))
  // Nor does what it says count, whatever that is.
  let (known, from) = try (PairingCodec.encode(studio.ring), travel.identity.publicIdentity)
  for book in [account.book.id, UUID()] {
    let word = MemoKeys(from: travel.id, to: studio.id, book: book, number: account.book.number, head: account.book.head, keys: [.init(key: Memo.newKey(), round: round)])
    try studio.ring.take(word, from: from, own: studio.identity.publicIdentity, now: 1)
  }
  #expect(try PairingCodec.encode(studio.ring) == known)

  // Let in again it has them all.
  try account.letIn(travel)
  #expect(keys(travel) == keys(studio) && studio.ring.lets(travel.id) && travel.ring.seals == studio.ring.seals)
}

/// Whoever runs the server can tell one device something else. It's found out as soon as the two hear from each other, and neither gets a key.
@Test func whoeverWasToldSomethingElseGetsNoKey() throws {
  let account = try Account()
  let (studio, travel, old) = (account.studio, account.travel, account.old)
  old.isAsleep = true
  studio.ring.takeOff([travel.id])
  try account.settle()
  let removal = try #require(account.changes.last)
  var signature = removal.signature
  signature[signature.count - 1] ^= 1
  old.ring.follow([.init(payload: removal.payload, signature: signature)], after: account.changes.count - 1)
  #expect(old.ring.lets(travel.id) && old.ring.book?.number == studio.ring.book?.number)
  for _ in 0 ..< 2 {
    try account.tell(studio, by: old)
    try account.tell(old, by: studio)
  }
  #expect(studio.ring.disagrees(old.id) && old.ring.disagrees(studio.id) && !studio.ring.hasAll(old.id) && !opens(old, studio))
  #expect(studio.ring.word(for: old.id, from: studio.id)?.keys == nil)
  // Nor do its keys count, which whoever is out may have too.
  let (astrayBook, known) = try (#require(old.ring.book), studio.ring.keys)
  try studio.ring.take(MemoKeys(from: old.id, to: studio.id, book: astrayBook.id, number: astrayBook.number, head: astrayBook.head, keys: [.init(key: Memo.newKey(), round: astrayBook.round)]),
                       from: old.identity.publicIdentity, own: studio.identity.publicIdentity, now: 1)
  #expect(studio.ring.keys == known)
  // Let in again, it knows what the others know, however far it was led astray, and locks with nothing from there.
  old.ring.follow((0 ..< 100).map { _ in .init(payload: Data(), signature: Data()) }, after: account.changes.count)
  let astray = try #require(old.ring.seals)
  studio.ring.takeOff([old.id])
  try account.settle()
  old.isAsleep = false
  try account.letIn(old)
  #expect(!studio.ring.disagrees(old.id) && keys(old) == keys(studio) && old.ring.seals == studio.ring.seals && old.ring.seals != astray)
}

/// Its person's word that one is out counts until the book has it, also when another device was quicker to say something, or this one is out itself.
@Test func whoeverADevicesPersonTookOffStaysOutThere() throws {
  let account = try Account()
  let (studio, travel, old) = (account.studio, account.travel, account.old), made = One(), more = One(), theirs = One(.phone)
  studio.ring.takeOff([travel.id])
  let book = try #require(studio.ring.book)
  // What it says before the book has that goes along: one it lets in, whom that one lets in, and its phones.
  var last = book
  for (one, by) in [(made, travel), (more, made), (theirs, travel)] {
    let change = try last.change(.letIn(one.device()), by: by.identity)
    studio.ring.follow([change], after: last.number)
    last.follow(change)
  }
  #expect(studio.ring.book?.members.count == book.members.count + 3 && [travel, made, more, theirs].allSatisfy { !studio.ring.lets($0.id) })
  // One change says all of that, or whoever runs the server could pass on the first and keep the others.
  #expect(studio.ring.steps == [.takeOff([travel.id, made.id, more.id])])
  // It lets in and takes off as many as it likes meanwhile: the change stays short enough to be one.
  for _ in 0 ..< 200 {
    let one = try One().device()
    for step in [AccountChange.Step.letIn(one), .takeOff([one.id])] {
      let change = try last.change(step, by: travel.identity)
      studio.ring.follow([change], after: last.number)
      last.follow(change)
    }
  }
  let step = try #require(studio.ring.steps.first)
  #expect(try studio.ring.steps.count == 1 && last.change(step, by: studio.identity).payload.count < 4096)
  var done = last
  try done.follow(last.change(step, by: studio.identity))
  #expect(done.members.map(\.id) == book.members.map(\.id).filter { $0 != travel.id })
  // It takes this one off first. Then nobody hears it from here, and still nobody here gets anything.
  try studio.ring.follow([last.change(.takeOff([studio.id]), by: travel.identity)], after: last.number)
  #expect(!studio.ring.lets(travel.id) && studio.ring.lets(old.id) && studio.ring.word(for: old.id, from: studio.id)?.keys == nil)
}

/// A device that says something hears that it's in the book, or a connection later what came since: then it's done, and isn't said again.
@Test func whatADeviceSaidIsDoneOnceTheBookHasIt() throws {
  let account = try Account()
  let (studio, travel, old) = (account.studio, account.travel, account.old)
  studio.ring.takeOff([travel.id])
  try account.make(#require(studio.ring.steps.first), by: studio)
  // Its person had second thoughts elsewhere before it heard, and wants one more off here.
  account.hear(old)
  try account.make(.letIn(travel.device()), by: old)
  studio.ring.takeOff([account.cloud.id])
  account.hear(studio)
  #expect(studio.ring.lets(travel.id) && studio.ring.steps == [.takeOff([account.cloud.id])])
}

/// Whoever runs the server can hold a removal back from one Mac, and send another one, which heard it, there to be let in again. It's told an
/// older story then: whoever it knew as out stays out, with whom they let in meanwhile, and nobody there gets the keys that it has from the others.
@Test func oneThatIsLetInAgainMindsWhomItKnewAsOut() throws {
  let account = try Account()
  let (studio, travel, old, phone) = (account.studio, account.travel, account.old, account.phone), (made, honest) = (One(), One())
  let behind = try #require(old.ring.book)
  studio.ring.takeOff([travel.id])
  old.isAsleep = true
  try account.settle()
  let (key, before) = try (#require(studio.ring.seals), keys(studio))
  #expect(keys(phone).contains(key) && !keys(old).contains(key))
  // What the Old Mac still goes by: there the Travel Mac is in, and lets others in.
  var told = behind
  for (new, by) in [(made, travel), (honest, old)] {
    try told.follow(told.change(.letIn(new.device()), by: by.identity))
  }
  studio.ring.begin(told.forAnother, by: old.id, in: studio.id)
  #expect(studio.ring.steps == [.takeOff([travel.id, made.id].sorted { $0.uuidString < $1.uuidString })] && studio.ring.lets(honest.id) && studio.ring.word(for: old.id, from: studio.id)?.keys == nil)
  try told.follow(told.change(#require(studio.ring.steps.first), by: studio.identity))
  studio.ring.begin(told.forAnother, by: old.id, in: studio.id)
  // Then they get this one's new key, and none from before, though it still has them.
  let from = try old.identity.publicIdentity
  try studio.ring.take(MemoKeys(from: old.id, to: studio.id, book: told.id, number: told.number, head: told.head), from: from, own: studio.identity.publicIdentity, now: 1)
  let given = try #require(studio.ring.word(for: old.id, from: studio.id)?.keys).map(\.key)
  #expect(given.first == studio.ring.seals && Set(given).isDisjoint(with: before) && before.contains(key) && Set(before).isSubset(of: keys(studio)))
  // One of those that they have themselves is no secret there.
  var other = studio.ring
  try other.take(MemoKeys(from: old.id, to: studio.id, book: told.id, number: told.number, head: told.head, keys: [.init(key: key, round: 0)]), from: from, own: studio.identity.publicIdentity, now: 1)
  #expect(other.word(for: old.id, from: studio.id)?.keys?.contains { $0.key == key } == true)
  // The one that lets it in is its person's, whatever it knew.
  try told.follow(told.change(.letIn(travel.device()), by: old.identity))
  studio.ring.begin(told.forAnother, by: travel.id, in: studio.id)
  #expect(studio.ring.steps.isEmpty && studio.ring.lets(travel.id))
}

/// An account that starts over on a Mac without the memo's keys gets them from the first one it lets in that has them, but not one that another
/// device leads it to.
@Test func theKeysFromBeforeGoToWhoeverBeganTheAccount() throws {
  let account = try Account()
  let new = One()
  var book = try AccountBook(first: new.device())
  try book.follow(book.change(.letIn(account.old.device()), by: new.identity))
  try book.follow(book.change(.letIn(account.studio.device()), by: new.identity))
  for (teller, isTold) in [(new, true), (account.old, false)] {
    var ring = account.studio.ring
    let before = ring.keys.map(\.key)
    ring.begin(book.forAnother, by: teller.id, in: new.id)
    try ring.take(MemoKeys(from: new.id, to: account.studio.id, book: book.id, number: book.number, head: book.head), from: new.identity.publicIdentity, own: account.studio.identity.publicIdentity, now: 1)
    let given = Set(ring.word(for: new.id, from: account.studio.id)?.keys?.map(\.key) ?? [])
    #expect(given.isSuperset(of: before) == isTold && given.isDisjoint(with: before) != isTold && !given.isEmpty && Set(before).isSubset(of: ring.keys.map(\.key)))
  }
}

@Test func aPhoneThatWasTakenOffIsSaidUntilItIsPairedAgain() throws {
  let account = try Account()
  let (studio, travel, phone) = (account.studio, account.travel, account.phone)
  try travel.pair(with: [(phone, 1)])
  try account.settle()
  #expect(studio.ring.book?.member(phone.id)?.by == [studio.id, travel.id])
  // One of its Macs is no longer paired with it, which takes nobody anything.
  let before = keys(studio)
  try travel.pair(with: [])
  try account.settle()
  #expect(studio.ring.lets(phone.id) && keys(studio) == before && studio.ring.ended.isEmpty)
  try travel.pair(with: [(phone, 1)])
  try account.settle()

  // Taken off, it is on each of them, and by that pairing none lets it in again, whenever its app comes to ending it.
  phone.isAsleep = true
  travel.ring.takeOff([phone.id])
  #expect(travel.ring.ended == [phone.id] && studio.ring.ended.isEmpty)
  try account.settle()
  #expect(studio.ring.ended == [phone.id] && studio.ring.book?.member(phone.id) == nil)
  try studio.pair(with: [(phone, 1)])
  #expect(studio.ring.steps.isEmpty && studio.ring.ended == [phone.id])
  try studio.pair(with: [])
  #expect(studio.ring.ended.isEmpty && studio.ring.steps.isEmpty)
  try studio.pair(with: [(phone, 1)])
  #expect(studio.ring.ended == [phone.id] && studio.ring.steps.isEmpty)
  // Only a new one does, which its person made.
  try travel.pair(with: [(phone, 2)])
  #expect(travel.ring.ended.isEmpty && travel.ring.pairingsOver(with: phone.id).count == 1)
  try account.settle()
  // The other one's pairing from before stays over, though the iPhone is in again.
  #expect(studio.ring.book?.member(phone.id)?.by == [travel.id] && studio.ring.ended == [phone.id] && studio.ring.steps.isEmpty && travel.ring.ended.isEmpty)
}

/// Whoever has a stolen Mac and a stolen iPhone lets the one in again by the other while their person takes off one after the other. Settings lists
/// neither then, and what the person's other devices were paired with before is over all the same.
@Test func whoeverAThiefLetsInAgainStaysOut() throws {
  for isPhone in [true, false] {
    let account = try Account()
    let (studio, travel, stolen, new, iPad) = (account.studio, account.travel, account.old, One(), One(.phone))
    let (first, other) = isPhone ? (account.phone, stolen) : (stolen, account.phone)
    try travel.pair(with: [(account.phone, 1)])
    try studio.pair(with: [(account.phone, 1), (iPad, 1)])
    try account.settle()
    try iPad.pair([(studio, 1), (stolen, 1)])
    try account.tell(iPad, by: studio)
    [travel, stolen, account.phone].forEach { $0.isAsleep = true }
    studio.ring.takeOff([first.id])
    try account.settle()
    try account.make(.letIn(first.device()), by: other)
    // One that's told who's in right then has a pairing from before too.
    try account.make(.letIn(new.device()), by: studio)
    new.ring.begin(account.book.forAnother, by: studio.id, in: studio.id)
    try new.pair(with: [(account.phone, 1)])
    if !isPhone {
      try account.make(.takeOff([first.id]), by: first)
    }
    account.hear(studio)
    studio.ring.takeOff([other.id])
    try account.settle()
    [travel, new, iPad].forEach(account.hear)
    #expect(Set(account.book.members.map(\.id)) == [studio.id, travel.id, account.cloud.id, iPad.id, new.id] && Set(account.book.gone) == [first.id, other.id], "\(isPhone)")
    #expect(travel.ring.ended == [account.phone.id] && new.ring.ended == [account.phone.id] && iPad.ring.ended == [stolen.id] && (travel.ring.steps + new.ring.steps).isEmpty, "\(isPhone)")
  }
}

/// A Mac that signed itself out is in another account by now. The iPhone names it though another Mac is in there still, also after it's told the whole book
/// anew. One that never was in its account is where it belongs, and so is that one for the next account.
@Test func aPhoneKnowsWhichOfItsMacsLeft() throws {
  let account = try Account()
  let (studio, travel, phone, work) = (account.studio, account.travel, account.phone, One())
  try travel.pair(with: [(phone, 1)])
  try account.settle()
  let macs = [(studio, 1), (travel, 1), (work, 1)]
  try phone.pair(macs, now: Account.now - 86_400_000)
  try phone.pair(macs)
  phone.ring.away = [work.id]
  #expect(phone.ring.moved.isEmpty)
  try account.make(.takeOff([studio.id]), by: studio)
  account.hear(phone)
  phone.ring.away = [work.id, studio.id]
  #expect(phone.ring.ended.isEmpty && !phone.ring.lets(studio.id) && phone.ring.seals != nil && phone.ring.moved == [studio.id])
  try account.make(.letIn(One().device()), by: travel)
  phone.ring.begin(account.book.forAnother, by: travel.id, in: studio.id)
  phone.ring.away = [work.id, studio.id]
  #expect(phone.ring.book?.head == account.book.head && phone.ring.moved == [studio.id])
  // One that was in there before it was paired, and one that came in after that.
  let new = One()
  for macs in [[(travel, 1), (account.old, 1)], [(travel, 1), (account.old, 1), (new, 1)]] {
    try phone.pair(macs, now: Account.now - 86_400_000)
  }
  try phone.pair([(travel, 1), (account.old, 1), (new, 1)])
  try account.make(.takeOff([account.old.id]), by: account.old)
  try account.make(.letIn(new.device()), by: travel)
  account.hear(phone)
  try account.make(.takeOff([new.id]), by: new)
  account.hear(phone)
  phone.ring.away = [account.old.id, new.id]
  #expect(phone.ring.lets(travel.id) && phone.ring.moved == [account.old.id, new.id])
  // While none of its Macs is in there it names any.
  try phone.pair([(work, 1)], now: Account.now - 86_400_000)
  try phone.pair([(work, 1)])
  phone.ring.away = [work.id]
  #expect(phone.ring.moved == [work.id])
  for at in [Account.now - 86_400_000, Account.now] {
    try phone.pair(macs, now: at)
  }
  var next = try AccountBook(first: work.device())
  try next.follow(next.change(.letIn(phone.device()), by: work.identity))
  phone.ring.begin(next.forAnother, by: work.id, in: work.id)
  phone.ring.away = [travel.id, studio.id]
  #expect(phone.ring.lets(work.id) && phone.ring.moved.isEmpty)
}

/// Its person paired an iPhone with a Mac that never answered, and then with another one. The last one alone is where they want it, whenever the first comes
/// back; also with an iPhone that has no account yet.
@Test func onlyTheLastPairingBringsAPhoneAlong() throws {
  let account = try Account(), (studio, phone, late, new) = (account.studio, account.phone, One(), One()), own = try phone.identity.publicIdentity
  func book(of one: One) throws -> AccountBook {
    var book = try AccountBook(first: one.device())
    try book.follow(book.change(.letIn(phone.device()), by: one.identity))
    return book.forAnother
  }
  func says(_ one: One) throws {
    let book = try book(of: one)
    try phone.ring.take(MemoKeys(from: one.id, to: phone.id, book: book.id, number: book.number, head: book.head, whole: book), from: one.identity.publicIdentity, own: own, root: one.id, now: Account.now)
  }
  try phone.pair([(studio, 1), (late, 1)])
  #expect(phone.ring.waits(for: late.id))
  try phone.pair([(studio, 1), (late, 1), (new, 1)])
  #expect(!phone.ring.waits(for: late.id) && phone.ring.waits(for: new.id))
  try says(late)
  #expect(phone.ring.book?.id == account.book.id)
  try says(new)
  #expect(phone.ring.book?.members.first?.id == new.id)
  try says(late)
  #expect(phone.ring.book?.members.first?.id == new.id)

  let fresh = One(.phone)
  try fresh.pair([])
  try fresh.pair([(late, 1)])
  #expect(fresh.ring.waits(for: late.id) && fresh.ring.wouldGoAlong(with: late.id))
}

/// The server no longer keeps what came after the book that a device has, as a stolen Mac made changes without end, and was taken off then. The device
/// can't know that, so it locks nothing. An iPhone has to be paired again, and goes by the Mac that its person does that with: not by what that one says
/// first, and by no other.
@Test func whoeverIsCutOffLocksNothing() throws {
  let account = try Account()
  let (studio, travel, phone) = (account.studio, account.travel, account.phone), own = try phone.identity.publicIdentity
  try travel.pair(with: [(phone, 1)])
  try account.settle()
  try phone.pair([(studio, 1), (travel, 1)], now: Account.now - 86_400_000)
  try phone.pair([(studio, 1), (travel, 1)])
  phone.isAsleep = true
  studio.ring.takeOff([travel.id])
  try account.settle()
  let book = try #require(studio.ring.book), before = phone.ring.known
  func says(isWhole: Bool = true) throws {
    try phone.ring.take(MemoKeys(from: studio.id, to: phone.id, book: book.id, number: book.number, head: book.head, whole: isWhole ? book.forAnother : nil), from: studio.identity.publicIdentity, own: own,
                        root: studio.id, now: Account.now)
  }
  #expect(phone.ring.seals != nil && phone.ring.moved.isEmpty && !phone.ring.needsPairing)
  phone.ring.isCutOff = true
  account.old.ring.isCutOff = true
  #expect(phone.ring.seals == nil && account.old.ring.seals == nil && phone.ring.needsPairing)
  try says()
  #expect(phone.ring.known == before && phone.ring.isCutOff)
  try phone.pair([(studio, 2), (travel, 1)])
  #expect(!phone.ring.needsPairing && phone.ring.wouldGoAlong(with: studio.id))
  try says(isWhole: false)
  #expect(phone.ring.known == before && phone.ring.wouldGoAlong(with: studio.id))
  try says()
  #expect(phone.ring.book?.head == book.head && phone.ring.ended == [travel.id] && !phone.ring.isCutOff && phone.ring.seals != nil)
  // Kept with all the rest.
  #expect(try JSONDecoder().decode(MemoRing.self, from: JSONEncoder().encode(account.old.ring)) == account.old.ring)
}

/// An iPhone that has no Mac left in its account is in none. It goes with one of its others once its person pairs it with that one again, and locks
/// nothing until then.
@Test func aPhoneWithoutAMacInItsAccountIsInNone() throws {
  let account = try Account()
  let (work, home, phone) = (account.studio, One(), account.phone), own = try phone.identity.publicIdentity
  var book = try AccountBook(first: home.device())
  try book.follow(book.change(.letIn(phone.device()), by: home.identity))
  func says() throws {
    try phone.ring.take(MemoKeys(from: home.id, to: phone.id, book: book.id, number: book.number, head: book.head, whole: book.forAnother), from: home.identity.publicIdentity, own: own, root: home.id, now: Account.now)
  }
  try phone.pair([(work, 1), (home, 1)], now: Account.now - 86_400_000)
  try phone.pair([(work, 1), (home, 1)])
  #expect(!phone.ring.wouldGoAlong(with: home.id) && !phone.ring.wouldGoAlong(with: work.id) && phone.ring.seals != nil)
  try says()
  #expect(phone.ring.book?.id == account.book.id && phone.ring.seals != nil)
  // Its person has it forget that Mac.
  phone.ring.home = .init(host: "cloud.example.com", pin: nil, account: UUID())
  try phone.pair([(home, 1)])
  #expect(!phone.ring.wouldGoAlong(with: home.id) && phone.ring.seals == nil && phone.ring.moved == [home.id])
  // It never was in this one, but there's no other. Whoever has the one Mac that it's paired with can't lead it into another account: its person pairs
  // the two again there.
  try says()
  #expect(phone.ring.book?.id == account.book.id && phone.ring.home != nil && phone.ring.seals == nil && phone.ring.moved == [home.id])
  // Nor does one lock anything whose Mac names another server.
  try phone.pair([(home, 1), (work, 1)], now: Account.now - 86_400_000)
  try phone.pair([(home, 1), (work, 1)])
  #expect(phone.ring.seals != nil && phone.ring.moved == [home.id])
  phone.ring.away = [work.id]
  #expect(phone.ring.seals == nil && phone.ring.moved == [home.id, work.id])
  // That one names the other account's server, which is this phone's own too once it goes along.
  phone.ring.away = [home.id]
  try phone.pair([(home, 2)])
  #expect(phone.ring.moved.isEmpty)
  try says()
  #expect(phone.ring.book?.head == book.head && phone.ring.seals != nil && !phone.ring.wouldGoAlong(with: home.id) && phone.ring.moved.isEmpty)
  // The account it was in is no longer its own, until its server says which one this is. It stays that with more of the same book.
  #expect(phone.ring.home == nil)
  phone.ring.home = .init(host: "cloud.example.com", pin: nil, account: UUID())
  let known = phone.ring.home, off = try book.change(.takeOff([phone.id]), by: home.identity)
  phone.ring.follow([off], after: book.number)
  book.follow(off)
  try book.follow(book.change(.letIn(phone.device()), by: home.identity))
  try phone.pair([(home, 3)])
  #expect(phone.ring.wouldGoAlong(with: home.id))
  try says()
  #expect(phone.ring.book?.head == book.head && phone.ring.home == known)
}

/// A Mac that wasn't in when another device was taken off hears of it once it's let in again, as does an iPhone of its Macs.
@Test func whoeverIsLetInAgainHearsWhoWentMeanwhile() throws {
  let account = try Account()
  let (studio, travel, phone) = (account.studio, account.travel, account.phone)
  try travel.pair(with: [(phone, 1)])
  try phone.pair([(studio, 1), (travel, 1)])
  try account.settle()
  (travel.isAsleep, phone.isAsleep) = (true, true)
  studio.ring.takeOff([phone.id])
  studio.ring.takeOff([travel.id])
  try account.settle()
  travel.isAsleep = false
  try account.letIn(travel)
  try travel.pair(with: [(phone, 1)])
  #expect(travel.ring.ended == [phone.id] && travel.ring.steps.isEmpty && studio.ring.book?.member(phone.id) == nil)

  let account2 = try Account()
  account2.studio.ring.takeOff([account2.travel.id])
  try account2.settle()
  let new = One(.phone)
  try new.pair([(account2.studio, 1), (account2.travel, 1)])
  try account2.studio.pair(with: [(account2.phone, 1), (new, 1)])
  try account2.settle()
  try account2.tell(new, by: account2.studio)
  #expect(new.ring.book?.head == account2.studio.ring.book?.head && new.ring.ended == [account2.travel.id])
}

/// A stolen iPhone was taken off while one of its Macs slept. The account begins anew before that one hears it, on another server or as its person
/// starts over: it's still out there, also for a Mac that learns only later which iPhones it has.
@Test func whoWasTakenOffStaysOutAsTheAccountBeginsAnew() throws {
  let account = try Account()
  let (studio, travel, phone) = (account.studio, account.travel, account.phone)
  try travel.pair(with: [(phone, 1)])
  try account.settle()
  (travel.isAsleep, phone.isAsleep) = (true, true)
  studio.ring.takeOff([phone.id])
  try account.settle()
  // Its person signs the Studio Mac out, which takes nobody else off, and in somewhere else.
  try account.make(.takeOff([studio.id]), by: studio)
  account.hear(studio)
  #expect(studio.ring.knownGone == [phone.id])
  var next = try AccountBook(first: studio.device(), gone: studio.ring.knownGone)
  studio.ring.begin(next)
  let new = One()
  for one in [travel, new] {
    try next.follow(next.change(.letIn(one.device()), by: studio.identity))
  }
  for (one, knows) in [(travel, true), (new, false)] {
    one.ring.begin(next.forAnother, by: studio.id, in: studio.id)
    try one.pair(with: [(phone, 1)])
    #expect(one.ring.ended == [phone.id] && one.ring.steps.isEmpty, "\(knows)")
    // Paired anew by its person it's in.
    try one.pair(with: [(phone, 2)])
    #expect(try one.ring.ended.isEmpty && one.ring.steps == [.letIn(phone.device())], "\(knows)")
  }
  // Paired for the first time after that, there's nothing from before.
  let last = One()
  try next.follow(next.change(.letIn(last.device()), by: studio.identity))
  try last.pair(with: [])
  last.ring.begin(next.forAnother, by: studio.id, in: studio.id)
  try last.pair(with: [(phone, 1)])
  #expect(try last.ring.ended.isEmpty && last.ring.steps == [.letIn(phone.device())])
}

/// Its account begins anew, or its Macs move to another one, while an iPhone's app is closed. It goes along with the one that its person pairs it with
/// again; and a Mac sees meanwhile that it's still elsewhere.
@Test func aPhoneGoesAlongOnlyWithAMacThatItIsPairedWithAgain() throws {
  let account = try Account()
  let (studio, travel, phone) = (account.studio, account.travel, account.phone), own = try phone.identity.publicIdentity
  try travel.pair(with: [(phone, 1)])
  try account.settle()
  try phone.pair([(studio, 1), (travel, 1)], now: Account.now - 86_400_000)
  try phone.pair([(studio, 1), (travel, 1)])
  let before = phone.ring.book
  func says(_ one: One, _ book: AccountBook) throws {
    try phone.ring.take(MemoKeys(from: one.id, to: phone.id, book: book.id, number: book.number, head: book.head, whole: book.forAnother), from: one.identity.publicIdentity, own: own, root: studio.id, now: Account.now)
  }
  var next = try AccountBook(first: studio.device())
  for (one, by) in [(travel, studio), (phone, studio), (phone, travel)] {
    try next.follow(next.change(.letIn(one.device()), by: by.identity))
  }
  var theirs = try AccountBook(first: travel.device())
  try theirs.follow(theirs.change(.letIn(phone.device()), by: travel.identity))
  try says(studio, next)
  #expect(phone.ring.book == before && phone.ring.disagrees(studio.id) && !phone.ring.disagrees(travel.id))
  // Until then it locks nothing: whoever is taken off in the new one it wouldn't hear.
  #expect(phone.ring.seals == nil)
  try says(travel, theirs)
  #expect(phone.ring.book == before)
  // What it says of the old one, its Mac takes as a sign.
  studio.ring.begin(next)
  let word = try #require(phone.ring.word(for: studio.id, from: phone.id))
  #expect(word.whole == nil && !studio.ring.disagrees(phone.id))
  try studio.ring.take(word, from: own, own: studio.identity.publicIdentity, now: Account.now)
  #expect(studio.ring.disagrees(phone.id))
  // Nor when each of them says so: whoever has the only one that it's paired with could lead it away. Its person hears which of them are.
  try phone.ring.take(MemoKeys(from: travel.id, to: phone.id, book: before!.id, number: before!.number, head: before!.head), from: travel.identity.publicIdentity, own: own, now: Account.now)
  #expect(phone.ring.moved == [studio.id])
  try says(travel, next)
  #expect(phone.ring.book == before && phone.ring.moved == [studio.id, travel.id])
  try phone.pair([(studio, 2), (travel, 1)])
  #expect(phone.ring.moved == [travel.id])
  try says(studio, next)
  #expect(phone.ring.book?.head == next.head && phone.ring.lets(studio.id) && phone.ring.lets(travel.id) && phone.ring.seals != nil && phone.ring.moved.isEmpty)
  try studio.ring.take(#require(phone.ring.word(for: studio.id, from: phone.id)), from: own, own: studio.identity.publicIdentity, now: Account.now)
  #expect(!studio.ring.disagrees(phone.id))
}

/// A Mac that asks to join goes by nothing that it knew before, as whoever was taken off since would still be in that: until it's told, or until
/// that very book lets it in again, which it can't do without everything that came before.
@Test func whoeverAsksToJoinCountsNobodyUntilItKnows() throws {
  let account = try Account()
  let (studio, travel, old) = (account.studio, account.travel, account.old)
  old.isAsleep = true
  try account.make(.takeOff([old.id]), by: old)
  try account.settle()
  studio.ring.takeOff([travel.id])
  try account.settle()
  #expect(old.ring.lets(travel.id) && old.ring.seals != nil)
  old.ring.ask()
  #expect(old.ring.book == nil && old.ring.seals == nil && !old.ring.lets(travel.id) && !old.ring.counts(studio.id) && old.ring.word(for: studio.id, from: old.id) == nil)
  old.ring.confirm(studio.id)
  #expect(try JSONDecoder().decode(MemoRing.self, from: JSONEncoder().encode(old.ring)).book == nil)
  // Whoever was taken off may say that it's in, in the place of what came since: its person compared digits with somebody else.
  var (theirs, stray) = (try #require(old.ring.known), old.ring)
  let back = try theirs.change(.letIn(old.device()), by: travel.identity)
  stray.follow([back], after: theirs.number)
  #expect(theirs.follow(back) != nil && stray.known?.member(old.id) != nil && stray.book == nil && stray.seals == nil)

  try account.make(.letIn(old.device()), by: studio)
  let number = try #require(old.ring.known?.number)
  old.ring.follow(Array(account.changes.dropFirst(number).prefix(2)), after: number)
  #expect(old.ring.book == nil && old.ring.known?.number == number + 2)
  old.ring.follow(Array(account.changes.dropFirst(number)), after: number)
  #expect(old.ring.book?.head == account.book.head && old.ring.lets(studio.id) && !old.ring.lets(travel.id) && old.ring.seals != nil)
  // The word of who's in may come later than all of that, from when it was let in: it's no other account's, and the keys it has by now it tells on.
  old.isAsleep = false
  try account.settle()
  let (book, shares) = (old.ring.book, keys(old))
  #expect(keys(studio).isSubset(of: shares) && old.ring.hasAll(studio.id))
  var earlier = try AccountBook(first: studio.device(), id: account.book.id)
  account.changes.forEach { earlier.follow($0) }
  #expect(book?.number == earlier.number)
  old.ring.follow([.init(payload: Data([1]), signature: Data())], after: earlier.number)
  old.ring.begin(earlier.forAnother, by: studio.id, in: studio.id)
  #expect(old.ring.book?.number == earlier.number + 1 && old.ring.steps.isEmpty && keys(old) == shares && old.ring.seals == studio.ring.seals && old.ring.hasAll(studio.id))
  // One that was in none before has nothing to forget.
  var new = MemoRing()
  new.ask()
  #expect(new.seals != nil)
}

/// In another account its person let each Mac in by its digits, whatever was before: only an iPhone comes in there by a pairing from before.
@Test func inAnotherAccountOnlyAPhoneStaysOut() throws {
  let account = try Account()
  let (studio, travel, phone) = (account.studio, account.travel, account.phone), stolen = One(.phone)
  try studio.pair(with: [(phone, 1), (stolen, 1)])
  try account.settle()
  try phone.pair([(studio, 1), (travel, 1)])
  studio.ring.takeOff([travel.id, stolen.id])
  try account.settle()
  #expect(phone.ring.ended == [travel.id] && Set(phone.ring.knownGone) == [travel.id, stolen.id])
  let new = One()
  var next = try AccountBook(first: studio.device())
  for (one, by) in [(travel, studio), (new, travel), (phone, studio), (stolen, travel)] {
    try next.follow(next.change(.letIn(one.device()), by: by.identity))
  }
  phone.ring.begin(next.forAnother, by: studio.id, in: studio.id)
  #expect(phone.ring.steps == [.takeOff([stolen.id])] && phone.ring.lets(travel.id) && phone.ring.lets(new.id) && phone.ring.ended.isEmpty)
}

/// A task host is out where its person took it off as a Mac is, whatever the server does with that. It says how far it knows the book, and gets no
/// key; and an iPhone that's let in again counts there, though the host was off all the while.
@Test func aHostGoesByTheBookToo() throws {
  let account = try Account()
  let (studio, cloud, phone) = (account.studio, account.cloud, account.phone)
  try cloud.pair(with: [(phone, 1)])
  cloud.isAsleep = true
  studio.ring.takeOff([phone.id])
  try account.settle()
  try studio.pair(with: [(phone, 2)])
  try account.settle()
  cloud.isAsleep = false
  account.hear(cloud)
  #expect(cloud.ring.ended.isEmpty && cloud.ring.book?.member(phone.id) != nil)

  let word = try #require(cloud.ring.word(for: studio.id, from: cloud.id, withKeys: false))
  #expect(word.keys == nil && word.whole == nil)
  try studio.ring.take(word, from: cloud.identity.publicIdentity, own: studio.identity.publicIdentity, now: 1)
  #expect(!studio.ring.disagrees(cloud.id) && studio.ring.word(for: cloud.id, from: studio.id)?.keys == nil && studio.ring.counts(cloud.id))
  let other = MemoKeys(from: cloud.id, to: studio.id, book: word.book, number: word.number, head: Data(count: 31) + [1], keys: [.init(key: Memo.newKey(), round: 0)])
  let before = studio.ring.keys
  try studio.ring.take(other, from: cloud.identity.publicIdentity, own: studio.identity.publicIdentity, now: 1)
  #expect(studio.ring.disagrees(cloud.id) && studio.ring.keys == before)
  // Whom it knows as taken off from an account before it doesn't take off in the next one: nobody takes a change from it, and it goes by the book.
  studio.ring.takeOff([phone.id])
  try account.settle()
  var next = try AccountBook(first: studio.device())
  for one in [cloud, phone] {
    try next.follow(next.change(.letIn(one.device()), by: studio.identity))
  }
  #expect(cloud.ring.book?.gone == [phone.id] && cloud.ring.ended == [phone.id])
  cloud.ring.begin(next.forAnother, by: studio.id, in: studio.id)
  #expect(cloud.ring.steps.isEmpty && cloud.ring.ended.isEmpty)
  studio.ring.takeOff([cloud.id])
  #expect(!studio.ring.counts(cloud.id) && studio.ring.book?.member(cloud.id) != nil)
}

/// An iPhone goes by the book of its person's Macs. Whoever has one of those can't lead it away from the others, or keep it.
@Test func aPhoneTakesNoBookFromJustAnyone() throws {
  let account = try Account()
  let (studio, travel, phone) = (account.studio, account.travel, account.phone), stranger = One()
  let own = try phone.identity.publicIdentity
  /// Its own book, which has that phone in it.
  func other(_ one: One) throws -> AccountBook {
    var book = try AccountBook(first: one.device())
    try book.follow(book.change(.letIn(phone.device()), by: one.identity))
    return book.forAnother
  }
  func tells(_ one: One, _ book: AccountBook, isPaired: Bool = true, now: Int64 = Account.now) throws {
    let word = MemoKeys(from: one.id, to: phone.id, book: book.id, number: book.number, head: book.head, whole: book)
    try phone.ring.take(word, from: one.identity.publicIdentity, own: own, root: isPaired ? one.id : nil, now: now)
  }
  var book = phone.ring.book
  // One that isn't in the account, one that is but isn't paired with it, and one that is, beside another one.
  let (theirs, next) = try (other(stranger), other(travel))
  try tells(stranger, theirs)
  try tells(travel, next, isPaired: false)
  try travel.pair(with: [(phone, 1)])
  try account.settle()
  try phone.pair([(studio, 1), (travel, 1)])
  book = phone.ring.book
  // Right after it was paired it may. Then it's used up, as it is once it told the one that the others go by.
  #expect(phone.ring.waits(for: travel.id) && !phone.ring.waits(for: studio.id))
  try tells(travel, #require(studio.ring.book).forAnother)
  #expect(!phone.ring.waits(for: travel.id) && phone.ring.book == book)
  try tells(travel, next)
  #expect(phone.ring.book == book)
  // One that names the account's own book, with somebody else in it.
  var forged = try #require(book)
  let key = try stranger.identity.publicIdentity.publicKey
  let words = try String(decoding: PairingCodec.encode(forged.forAnother), as: UTF8.self)
  forged = try JSONDecoder().decode(AccountBook.self, from: Data(words.replacingOccurrences(of: studio.device().publicKey.base64EncodedString(), with: key.base64EncodedString()).utf8))
  try tells(travel, forged)
  #expect(phone.ring.book == book && forged.head != book?.head && forged.id == book?.id)

  // One that was taken off is told for nothing, also when it's let in again with somebody else's key.
  studio.ring.takeOff([travel.id])
  try account.settle()
  book = phone.ring.book
  #expect(phone.ring.ended.contains(travel.id) && book?.member(travel.id) == nil && book?.member(phone.id)?.by == [studio.id])
  try tells(travel, next)
  try phone.pair([(studio, 1), (travel, 1)])
  #expect(phone.ring.book == book && phone.ring.ended.count == 1)
  for (key, isBack) in try [(One().device().publicKey, false), (travel.device().publicKey, true)] {
    try account.make(.letIn(.init(id: travel.id, name: "Mac", publicKey: key, kind: .mac)), by: studio)
    account.hear(phone)
    try phone.pair([(studio, 1), (travel, 1)])
    #expect(phone.ring.ended.isEmpty == isBack)
    try account.make(.takeOff([travel.id]), by: studio)
    account.hear(phone)
  }
  // Its person pairs it with one again, which goes by the same book: with that it may no longer bring it into another.
  try phone.pair([(studio, 2), (travel, 1)])
  #expect(phone.ring.waits(for: studio.id))
  try phone.ring.take(MemoKeys(from: studio.id, to: phone.id, book: account.book.id, number: account.book.number, head: account.book.head), from: studio.identity.publicIdentity, own: own, now: 1)
  #expect(!phone.ring.waits(for: studio.id))
  // Or with one that was taken off, and for a day that one may.
  try phone.pair([(studio, 2), (travel, 2)])
  #expect(phone.ring.ended.isEmpty && phone.ring.waits(for: travel.id))
  try tells(travel, next, now: Account.now + 86_400_000)
  #expect(phone.ring.book != nil && phone.ring.book?.id != next.id)
  try phone.pair([(studio, 2), (travel, 3)])
  let before = phone.ring.keys.map(\.key)
  try tells(travel, next)
  #expect(phone.ring.book?.id == next.id && phone.ring.seals.map(before.contains) == false)
}

/// A Mac that its person signs out wasn't taken off. The iPhone that was in the account by it goes along once the two are paired again.
@Test func aPhoneGoesWithItsOnlyMac() throws {
  let account = try Account()
  let (studio, travel, phone) = (account.studio, account.travel, account.phone), own = try phone.identity.publicIdentity
  func over(_ one: One, also other: One? = nil) throws -> AccountBook {
    var book = try AccountBook(first: one.device())
    try book.follow(book.change(.letIn(phone.device()), by: one.identity))
    return book.forAnother
  }
  func tells(_ one: One, _ book: AccountBook) throws {
    try phone.ring.take(MemoKeys(from: one.id, to: phone.id, book: book.id, number: book.number, head: book.head, whole: book), from: one.identity.publicIdentity, own: own, root: one.id, now: 1)
  }
  // Its account starts over with it, which the iPhone hears from nobody else.
  let next = try over(studio)
  try tells(studio, next)
  #expect(phone.ring.book?.id == account.book.id && phone.ring.moved == [studio.id])
  try phone.pair([(studio, 2)])
  try tells(studio, next)
  #expect(phone.ring.book?.id == next.id)
  // It signs out, and in again.
  var left = next
  let change = try left.change(.takeOff([studio.id]), by: studio.identity)
  left.follow(change)
  phone.ring.follow([change], after: next.number)
  #expect(phone.ring.ended.isEmpty && phone.ring.book?.member(phone.id) == nil && !phone.ring.lets(studio.id))
  let again = try over(studio)
  try tells(studio, again)
  #expect(phone.ring.book?.id == next.id && phone.ring.moved == [studio.id])
  try phone.pair([(studio, 3)])
  try tells(studio, again)
  #expect(phone.ring.book?.id == again.id && phone.ring.lets(studio.id) && phone.ring.moved.isEmpty)
  // With another one there it stays, whatever the first does.
  try phone.pair([(studio, 3), (travel, 1)])
  var both = again
  try both.follow(both.change(.letIn(travel.device()), by: studio.identity))
  try both.follow(both.change(.letIn(phone.device()), by: travel.identity))
  try both.follow(both.change(.takeOff([studio.id]), by: studio.identity))
  phone.ring.follow(both.recent, after: again.number)
  #expect(phone.ring.book?.head == both.head && phone.ring.book?.member(phone.id)?.by == [travel.id] && phone.ring.ended.isEmpty)
  try tells(studio, over(studio))
  #expect(phone.ring.book?.head == both.head)
}

/// In no account any more, an iPhone says which of its Macs is in another one, but not one that was taken off, and goes along with none by itself.
@Test func aPhoneInNoAccountTakesNoneFromAMacThatIsOut() throws {
  let account = try Account()
  let (studio, travel, phone) = (account.studio, account.travel, account.phone)
  try travel.pair(with: [(phone, 1)])
  try account.settle()
  try phone.pair([(studio, 1), (travel, 1)])
  studio.ring.takeOff([travel.id])
  try account.settle()
  try account.make(.takeOff([studio.id]), by: studio)
  account.hear(phone)
  #expect(phone.ring.ended == [travel.id] && phone.ring.book?.member(phone.id) == nil)
  for one in [travel, studio] {
    var book = try AccountBook(first: one.device())
    try book.follow(book.change(.letIn(phone.device()), by: one.identity))
    try phone.ring.take(MemoKeys(from: one.id, to: phone.id, book: book.id, number: book.number, head: book.head, whole: book.forAnother), from: one.identity.publicIdentity,
                        own: phone.identity.publicIdentity, root: one.id, now: Account.now)
    #expect(phone.ring.book?.id == account.book.id && phone.ring.moved == (one === studio ? [studio.id] : []))
  }
}

/// A device that's in another account now opens what it sealed before, and seals nothing with a key that somebody from before knows.
@Test func theKeysFromAnotherAccountOnlyOpen() throws {
  let account = try Account()
  let (studio, travel) = (account.studio, account.travel)
  let before = travel.ring.keys
  try travel.ring.begin(AccountBook(first: travel.device()))
  #expect(travel.ring.keys.count == before.count + 1 && travel.ring.keys.dropFirst().allSatisfy { $0.round == -1 } && !before.map(\.key).contains(travel.ring.seals ?? Data()))
  #expect(!travel.ring.lets(studio.id) && travel.ring.word(for: studio.id, from: travel.id) == nil)
  // One that knows no account tells nobody anything, and keeps its keys.
  let new = MemoRing()
  #expect(new.book == nil && new.seals != nil && new.word(for: studio.id, from: travel.id) == nil)
}

/// Whoever has one of the devices can give away keys without end, each said to be the newest. The others keep each other's, those from before
/// somebody left too, and a new device gets them.
@Test func nobodyFillsTheRoomForKeys() throws {
  let account = try Account()
  let (travel, others) = (account.travel, [account.studio, account.old, account.phone])
  // Somebody left once, so what they all have by now is from before that.
  account.studio.ring.takeOff([account.cloud.id])
  try account.settle()
  // What it was the first to tell is in the same room as what it makes up.
  let before = others.map { one in (one.ring.made.all + one.ring.told.filter { $0.key != travel.id }.values.flatMap(\.all)).map(\.key) }
  travel.isAsleep = true
  func flood(_ rounds: [Int]) throws {
    for (one, before) in zip(others, before) {
      let word = MemoKeys(from: travel.id, to: one.id, book: account.book.id, number: account.book.number, head: account.book.head,
                          keys: (0 ..< 1024).map { .init(key: Memo.newKey(), round: rounds[$0 % rounds.count]) })
      let from = try travel.identity.publicIdentity
      try one.ring.take(MemoKeys.open(word.signed(by: travel.identity), from: travel.id, to: one.id, publicKey: from.publicKey), from: from,
                        own: one.identity.publicIdentity, now: 1)
      #expect(Set(before).isSubset(of: keys(one)) && one.ring.told.values.reduce(0) { $0 + $1.count } <= MemoRing.mostTold && one.ring.keys.allSatisfy { $0.round <= account.book.round })
    }
  }
  // Of one round it can have no more than there are devices, and of those from before no more than fit beside the others'.
  try flood([.max])
  #expect(others.allSatisfy { one in one.ring.told[travel.id]?.all.count { $0.round == account.book.round } == AccountBook.mostMembers })
  try flood([-1])
  #expect(others.allSatisfy { $0.ring.told[travel.id]?.before.count == MemoRing.mostOfOne })
  // In each round there's room for what's new in it, whoever says so.
  let made = One()
  try account.make(.letIn(made.device()), by: travel)
  try account.make(.takeOff([made.id]), by: travel)
  others.forEach(account.hear)
  try flood([.max, -1, 0])

  account.studio.ring.takeOff([travel.id])
  try account.settle()
  #expect(others.allSatisfy { one in others.allSatisfy { opens($0, one) } && !opens(travel, one) && one.ring.keys.count { $0.round == account.book.round } == 3 })
  #expect(zip(others, before).allSatisfy { one, before in Set(before).isSubset(of: keys(one)) })
  // One that's let in now has no room for all of that either: the others tell what's made up last, though each of them passed it on to the others.
  let new = One()
  let change = try account.book.change(.letIn(new.device()), by: account.studio.identity)
  try account.make(.letIn(new.device()), by: account.studio)
  #expect(change.payload.count > 0)
  others.forEach(account.hear)
  new.ring.begin(account.book.forAnother, by: account.studio.id, in: account.studio.id)
  for one in others where one.kind != .phone {
    try account.tell(one, by: new)
    try account.tell(new, by: one)
  }
  #expect(before.allSatisfy { Set($0).isSubset(of: keys(new)) })
}

/// Once there's no more room, each of those that told the most gives up what it told last: the first ones are those that nobody else may have.
@Test func whatWasToldLastMakesRoom() throws {
  let account = try Account()
  let (studio, new) = (account.studio, One())
  try account.letIn(new)
  studio.ring.takeOff([account.cloud.id])
  try account.settle()
  let tellers = [account.travel, account.old, account.phone, new]
  let given = tellers.map { _ in (0 ..< MemoRing.mostOfOne).map { _ in MemoRing.Key(key: Memo.newKey(), round: 0) } }
  for (one, keys) in zip(tellers, given) {
    let word = MemoKeys(from: one.id, to: studio.id, book: account.book.id, number: account.book.number, head: account.book.head, keys: keys)
    try studio.ring.take(word, from: one.identity.publicIdentity, own: studio.identity.publicIdentity, now: 1)
  }
  for (one, keys) in zip(tellers, given) {
    let kept = studio.ring.told[one.id]?.before.filter(keys.contains) ?? []
    #expect(kept.count > MemoRing.mostOfOne / 2 && kept.count < MemoRing.mostOfOne && kept == Array(keys.prefix(kept.count)))
  }
}

/// A stolen device can have the others make key after key, by letting one in and taking it off again. One that's let in later still opens what they
/// locked before that and after it, also what one locked that's gone by then.
@Test func whatTheOthersWereMadeToMakeHidesNothing() throws {
  let account = try Account()
  let (studio, old, travel) = (account.studio, account.old, account.travel), made = try One().device()
  func rounds(_ count: Int, by one: One) throws {
    for _ in 0 ..< count {
      try account.make(.letIn(made), by: one)
      try account.make(.takeOff([made.id]), by: one)
      try account.settle()
    }
  }
  // Some that were locked with, from before.
  try rounds(4, by: studio)
  let before = keys(studio).union(keys(old))
  travel.isAsleep = true
  (studio.isAsleep, old.isAsleep) = (false, false)
  for _ in 0 ..< MemoRing.mostOwn + 10 {
    try account.make(.letIn(made), by: travel)
    try account.make(.takeOff([made.id]), by: travel)
    [studio, old].forEach(account.hear)
    // Each tells the other its new one, and so passes on as many.
    for (to, by) in [(old, studio), (studio, old), (old, studio)] {
      try account.tell(to, by: by)
    }
  }
  #expect(studio.ring.told[old.id]?.rounds.count ?? 0 > MemoRing.mostOwn)
  studio.ring.takeOff([travel.id])
  try account.settle()
  try rounds(4, by: studio)
  let after = Set([studio, old].flatMap { $0.ring.made.rounds.prefix(4) }.map(\.key))
  studio.ring.takeOff([old.id])
  old.isAsleep = true
  try account.settle()
  let new = One()
  try account.letIn(new)
  account.phone.isAsleep = true
  try account.tell(studio, by: new)
  try account.tell(new, by: studio)
  #expect(before.isSubset(of: keys(new)) && after.isSubset(of: keys(new)) && new.ring.told[studio.id]?.count ?? 0 <= MemoRing.mostOfOne + AccountBook.mostMembers)
}

/// Whoever has one of the devices can let others in and take them off all day, each time for a new key.
@Test func aDeviceKeepsSoManyKeysOfItsOwn() throws {
  let account = try Account()
  let made = try One().device(), first = try #require(account.studio.ring.made.rounds.last)
  for _ in 0 ..< MemoRing.mostOwn + 5 {
    try account.make(.letIn(made), by: account.travel)
    try account.make(.takeOff([made.id]), by: account.travel)
  }
  account.hear(account.studio)
  // Those that all came at once took one key.
  #expect(account.studio.ring.book == account.book && account.studio.ring.keys.count { $0.round > 0 } == 1)
  var last: Data?
  for _ in 0 ..< MemoRing.mostOwn + 5 {
    try account.make(.letIn(made), by: account.travel)
    account.hear(account.studio)
    last = account.studio.ring.seals
    try account.make(.takeOff([made.id]), by: account.travel)
    account.hear(account.studio)
  }
  // The one from before all that is still there, and so is the last one.
  #expect(account.studio.ring.made.count == MemoRing.mostOwn && account.studio.ring.keys[0].round == account.book.round)
  #expect(account.studio.ring.keys.contains { $0.key == first.key } && account.studio.ring.keys.contains { $0.key == last })
}

@Test func onlyAWholeWordCounts() throws {
  let (one, other) = (One(), One())
  let from = try one.identity.publicIdentity.publicKey
  func word(to: UUID? = nil, number: Int = 0, keys: [MemoRing.Key]? = [.init(key: Memo.newKey(), round: 0)]) -> MemoKeys {
    MemoKeys(from: one.id, to: to ?? other.id, book: UUID(), number: number, head: Data(count: 32), keys: keys)
  }
  for right in [word(), word(keys: nil), word(number: .max)] {
    #expect(try MemoKeys.open(right.signed(by: one.identity), from: one.id, to: other.id, publicKey: from) == right)
  }
  let long = MemoKeys(from: one.id, to: other.id, book: UUID(), number: 0, head: Data(count: 196_000))
  for wrong in [word(to: UUID()), word(number: -1), word(keys: [.init(key: Data(count: 31), round: 0)]), long] {
    #expect(throws: PairingError.invalidData) { try MemoKeys.open(wrong.signed(by: one.identity), from: one.id, to: other.id, publicKey: from) }
  }
  #expect(throws: (any Error).self) { try MemoKeys.open(word().signed(by: other.identity), from: one.id, to: other.id, publicKey: from) }
}

/// Whoever has one of the devices can make the largest changes, let in as many as there's room for, and give away as many keys.
@Test func aRingStaysSmallEnoughToSave() async throws {
  let place = FileManager.default.temporaryDirectory.appendingPathComponent("memo-\(UUID().uuidString)")
  defer { try? FileManager.default.removeItem(at: place) }
  let memo = try await DeviceIdentityFileStore(role: .mac, folder: place).memo()
  let (studio, others) = (One(), (0 ..< 20).map { _ in One() })
  var book = try AccountBook(first: studio.device())
  for one in others {
    try book.follow(book.change(.letIn(.init(id: one.id, name: String(repeating: "\u{1F469}", count: 15), publicKey: one.identity.publicIdentity.publicKey, kind: .mac)), by: studio.identity))
  }
  let phones = try (0 ..< 32).map { _ in try (One(.phone).device(), Set((0 ..< 4).map { _ in UUID() })) }
  memo.change { ring in
    ring.own = studio.id
    ring.pair(with: phones)
    ring.begin(AccountBook(first: book.members[0].device, gone: phones.map(\.0.id) + (0 ..< 32).map { _ in UUID() }))
    for _ in 0 ... MemoRing.mostOwn {
      ring.begin(AccountBook(first: book.members[0].device, gone: ring.knownGone))
    }
    ring.begin(book.forAnother, by: others[0].id, in: studio.id)
    ring.follow((0 ..< 100).map { _ in .init(payload: Data(count: 4096), signature: Data(count: 80)) }, after: book.number)
  }
  let last = try #require(memo.ring.book), own = try studio.identity.publicIdentity, from = try others[0].identity.publicIdentity
  let word = MemoKeys(from: from.id, to: own.id, book: last.id, number: last.number, head: last.head, keys: (0 ..< 1024).map { _ in .init(key: Memo.newKey(), round: 1 << 39) })
  memo.change { $0.take(word, from: from, own: own, now: 1) }
  for one in others {
    let past = try MemoKeys(from: one.id, to: own.id, book: last.id, number: last.number, head: last.head, keys: (0 ..< 1024).map { _ in .init(key: Memo.newKey(), round: -1) })
    try memo.change { try? $0.take(past, from: one.identity.publicIdentity, own: own, now: 1) }
    try memo.change { try? $0.answer(one.id, comparison: Data(count: 32)) }
  }
  memo.change { $0.takeOff(others.map(\.id)) }
  let size = try Data(contentsOf: place.appendingPathComponent("memo-mac.json")).count
  #expect(memo.ring.keys.count == MemoRing.mostOwn + MemoRing.mostTold && size > 170 * 1024 && memo.ring.ended.count == phones.count && size < SignedPayload.maximumPayloadBytes)
  #expect(try await DeviceIdentityFileStore(role: .mac, folder: place).memo().ring == memo.ring)
}

@Test func aFileStoreKeepsOneMemoRing() async throws {
  let place = FileManager.default.temporaryDirectory.appendingPathComponent("memo-\(UUID().uuidString)")
  defer { try? FileManager.default.removeItem(at: place) }
  let store = DeviceIdentityFileStore(role: .mac, folder: place)
  let same = try await store.memo()
  #expect(try await store.memo() === same)
  // It saves on its own, whoever asked for it still there or not.
  let memo = try await DeviceIdentityFileStore(role: .mac, folder: place).memo()
  #expect(memo.ring == same.ring)
  let (studio, travel) = (One(), One())
  let first = try studio.device(), next = try travel.device()
  memo.change {
    $0.own = studio.id
    $0.begin(AccountBook(first: first))
    $0.letIn(next)
  }
  #expect(memo.ring != same.ring && memo.ring.steps == [.letIn(next)])
  #expect(try await DeviceIdentityFileStore(role: .mac, folder: place).memo().ring == memo.ring)
  // A key that can't be kept isn't used, and the ones before may be known to whoever is out: so nothing seals until one can be. Who's out is out.
  let before = memo.ring
  try FileManager.default.removeItem(at: place)
  try Data().write(to: place)
  memo.change { $0.takeOff([travel.id]) }
  #expect(memo.ring.keys == before.keys && memo.ring.seals == nil && memo.ring.steps == [.takeOff([travel.id])])
  try FileManager.default.removeItem(at: place)
  memo.change { $0.finish(.takeOff([UUID()])) }
  #expect(memo.ring.seals != nil && memo.ring.seals != before.seals)
  #expect(try await DeviceIdentityFileStore(role: .mac, folder: place).memo().ring == memo.ring)
  // The next change saves what couldn't be, whether it changes something or not.
  try FileManager.default.removeItem(at: place)
  try Data().write(to: place)
  memo.change { $0.home = .init(host: "one.example", pin: nil, account: UUID()) }
  try FileManager.default.removeItem(at: place)
  memo.change { _ in }
  let saved = memo.ring
  #expect(try await DeviceIdentityFileStore(role: .mac, folder: place).memo().ring == saved && saved.home?.host == "one.example")
  // Nothing is saved that couldn't be read back.
  memo.change { $0.home = .init(host: String(repeating: "a", count: SignedPayload.maximumPayloadBytes), pin: nil, account: UUID()) }
  #expect(try await DeviceIdentityFileStore(role: .mac, folder: place).memo().ring == saved)
  // One from before there were books keeps its keys.
  let key = Memo.newKey()
  try Data(#"{"devices":[{"has":1,"id":"\#(travel.id)","isOut":false,"root":"\#(studio.id)","since":10}],"keys":[{"key":"\#(key.base64EncodedString())","round":3}]}"#.utf8)
    .write(to: place.appendingPathComponent("memo-mac.json"))
  let old = try await DeviceIdentityFileStore(role: .mac, folder: place).memo()
  #expect(old.ring.keys == [.init(key: key, round: 3)] && old.ring.seals == key && old.ring.book == nil)
  // A file that doesn't read is an error, never a reason for a new key.
  try Data("[]".utf8).write(to: place.appendingPathComponent("memo-mac.json"))
  await #expect(throws: (any Error).self) { try await DeviceIdentityFileStore(role: .mac, folder: place).memo() }
}

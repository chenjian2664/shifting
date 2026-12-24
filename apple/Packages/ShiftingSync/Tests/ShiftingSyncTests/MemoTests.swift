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

/// The Studio Mac let the Travel Mac in at 10 and a Cloud host at 20, and an iPhone is paired with it.
private struct Ring {
  let studio = UUID(), travel = UUID(), cloud = UUID(), phone = UUID()
  var ring = MemoRing()

  init() {
    follow()
  }

  /// The Studio Mac's ring after the account's list says this.
  mutating func follow(travel: Int64? = 10, cloudIsHost: Bool = true, phones: Bool? = true, gone: Set<UUID> = [], now: Int64 = 100) {
    var computers: [UUID: (since: Int64, isHost: Bool, by: UUID?)] = [cloud: (20, cloudIsHost, nil)]
    computers[self.travel] = travel.map { ($0, false, nil) }
    ring.follow(computers: computers, phones: phones.map { $0 ? [phone] : [] }, gone: gone, in: studio, now: now)
  }

  func word(from: UUID, _ keys: [MemoRing.Key], out: [MemoRing.Out] = []) -> MemoKeys {
    MemoKeys(from: from, to: studio, keys: keys, out: out)
  }

  func lets(_ id: UUID) -> Bool {
    ring.lets(id, in: studio)
  }
}

@Test func whoMayHaveAMemosKeys() {
  var account = Ring()
  let first = account.ring.keys
  #expect(account.lets(account.travel) && account.lets(account.phone) && !account.lets(account.cloud) && !account.lets(UUID()))
  #expect(account.ring.out(in: account.studio) == [.init(id: account.cloud, since: 20)])
  // Once a Cloud host, always one, unless it's let in again as something else.
  account.follow(cloudIsHost: false)
  #expect(!account.lets(account.cloud))
  // While it isn't known which phones are paired, none is taken for gone.
  account.follow(phones: nil)
  #expect(account.lets(account.phone) && account.ring.keys == first)

  // One that's gone knows the keys so far. The next is new, and comes first.
  account.follow(travel: nil)
  let second = account.ring.keys
  #expect(!account.lets(account.travel) && second.count == 2 && second.last == first[0] && second[0].round == 1)
  account.follow(travel: 10)
  #expect(!account.lets(account.travel) && account.ring.keys == second)
  account.follow(travel: 90)
  #expect(account.lets(account.travel) && account.ring.keys == second)
  account.ring.takeOff(account.travel, in: account.studio)
  account.follow(travel: 90)
  #expect(!account.lets(account.travel) && account.ring.keys.map(\.round) == [2, 1, 0])

  // A phone this Mac isn't paired with any more, and one that was another Mac's, had the keys too.
  account.follow(travel: 90, phones: false)
  #expect(!account.lets(account.phone) && account.ring.keys.count == 4)
  account.follow(travel: 90)
  #expect(account.lets(account.phone))
  let other = UUID()
  account.follow(travel: 90, gone: [other])
  account.follow(travel: 90, gone: [other], now: 200)
  #expect(account.ring.keys.count == 5 && account.ring.out(in: account.studio).last == .init(id: other, since: 100))
  // Of another account nothing is known here.
  #expect(!account.ring.lets(account.phone, in: account.travel) && account.ring.out(in: account.travel).isEmpty)
}

@Test func whatAnotherDeviceKnowsOfAMemo() {
  var account = Ring()
  let own = account.ring.keys[0]
  let (older, newer) = (MemoRing.Key(key: Memo.newKey(), round: 0), MemoRing.Key(key: Memo.newKey(), round: 3))
  #expect(!account.ring.hasAll(account.travel, in: account.studio))
  account.ring.take(account.word(from: account.travel, [newer, older]), in: account.studio, now: 100)
  // The newest round's first, and this device's own before others of its round.
  #expect(account.ring.keys == [newer, own, older] && !account.ring.hasAll(account.travel, in: account.studio))
  account.ring.take(account.word(from: account.travel, [newer, older, own]), in: account.studio, now: 100)
  #expect(account.ring.keys == [newer, own, older] && account.ring.hasAll(account.travel, in: account.studio))
  // One that would leave no round to come after it.
  account.ring.take(account.word(from: account.travel, [.init(key: Memo.newKey(), round: .max)]), in: account.studio, now: 100)
  #expect(account.ring.keys.count == 3)

  // The Travel Mac knows which is a Cloud host from when the server still said so. Its phones are this Mac's own business.
  var fooled = MemoRing()
  fooled.follow(computers: [account.travel: (10, false, nil), account.cloud: (20, false, nil)], phones: [account.phone], gone: [], in: account.studio, now: 100)
  fooled.take(account.word(from: account.travel, [newer], out: [.init(id: account.cloud, since: 20), .init(id: account.phone, since: 500), .init(id: account.studio, since: 50)]),
              in: account.studio, now: 100)
  #expect(!fooled.lets(account.cloud, in: account.studio) && fooled.lets(account.phone, in: account.studio) && !fooled.isOut(account.studio, in: account.studio))
  #expect(fooled.keys.map(\.round) == [4, 3, 0])
  // It was let in again since, which that device didn't hear of yet; and no word counts for a time to come.
  account.follow(travel: 90)
  account.ring.take(account.word(from: account.cloud, [], out: [.init(id: account.travel, since: 10)]), in: account.studio, now: 100)
  #expect(account.lets(account.travel))
  account.ring.take(account.word(from: account.cloud, [], out: [.init(id: account.travel, since: .max)]), in: account.studio, now: 100)
  #expect(account.ring.out(in: account.studio).contains(.init(id: account.travel, since: 100)))
}

/// A computer that was taken off can still sign, and whoever runs the server can show that to those who haven't heard yet: whom it let in
/// meanwhile is out as well once they hear, with whom that one let in, unless the one that says so knows them.
@Test func whomATakenOffComputerLetInGoesWithIt() {
  let (studio, travel, home, old, made, more) = (UUID(), UUID(), UUID(), UUID(), UUID(), UUID())
  func word(known: [UUID]) -> MemoKeys {
    MemoKeys(from: home, to: UUID(), keys: [.init(key: Memo.newKey(), round: 1)], out: [.init(id: travel, since: 10)], known: known)
  }
  var ring = MemoRing()
  ring.follow(computers: [home: (5, false, studio), travel: (10, false, studio), old: (20, false, travel), made: (30, false, travel), more: (31, false, made)],
              phones: nil, gone: [], in: studio, now: 100)
  ring.take(word(known: [old]), in: studio, now: 100)
  #expect(Set(ring.known(in: studio)) == [home, old] && [travel, made, more].allSatisfy { ring.isOut($0, in: studio) })
  // None of them gets what's sealed with from now on.
  #expect(ring.keys.first?.round == 2)
  // Said again, or by one that says nothing of whom it knows, it changes nothing.
  let settled = ring
  ring.take(MemoKeys(from: home, to: UUID(), keys: []), in: studio, now: 100)
  #expect(ring.known(in: studio) == settled.known(in: studio))

  // A new computer hears it from the one that lets it in, before it takes anyone for one of the account.
  var new = MemoRing()
  new.start(out: [travel], known: [home, old], in: studio, now: 100)
  #expect(new.isOut(travel, in: studio) && Set(new.known(in: studio)) == [home, old])
  new.follow(computers: [home: (5, false, studio), old: (20, false, travel), travel: (10, false, studio)], phones: nil, gone: [], in: studio, now: 100)
  #expect(Set(new.known(in: studio)) == [home, old] && new.keys.count == 1)
}

/// Whoever has one of the devices can sign that thousands were taken off that never were.
@Test func aRingStaysSmallEnoughToRead() async throws {
  let place = FileManager.default.temporaryDirectory.appendingPathComponent("memo-\(UUID().uuidString)")
  defer { try? FileManager.default.removeItem(at: place) }
  let (root, phone) = (UUID(), UUID())
  let memo = try await DeviceIdentityFileStore(role: .mac, folder: place).memo()
  for _ in 0 ..< 40 {
    memo.change { $0.follow(computers: [:], phones: [phone], gone: Set((0 ..< 64).map { _ in UUID() }), in: root, now: 100) }
  }
  #expect(memo.ring.out(in: root).count == MemoRing.mostOut && memo.ring.keys.count <= 40)
  #expect(try await DeviceIdentityFileStore(role: .mac, folder: place).memo().ring == memo.ring)
  // A real computer still finds its place.
  let travel = UUID()
  memo.change { $0.follow(computers: [travel: (10, false, root)], phones: [phone], gone: [], in: root, now: 100) }
  #expect(memo.ring.lets(travel, in: root))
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
  memo.change { $0.follow(computers: [UUID(): (10, true, nil)], phones: [UUID()], gone: [UUID()], in: UUID(), now: 100) }
  #expect(memo.ring != same.ring)
  #expect(try await DeviceIdentityFileStore(role: .mac, folder: place).memo().ring == memo.ring)
  // A key that can't be kept isn't used.
  let before = memo.ring
  try FileManager.default.removeItem(at: place)
  try Data().write(to: place)
  memo.change { $0.follow(computers: [:], phones: [], gone: [UUID()], in: UUID(), now: 200) }
  #expect(memo.ring == before)
  // A file that doesn't read is an error, never a reason for a new key.
  try FileManager.default.removeItem(at: place)
  try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
  try Data("[]".utf8).write(to: place.appendingPathComponent("memo-mac.json"))
  await #expect(throws: (any Error).self) { try await DeviceIdentityFileStore(role: .mac, folder: place).memo() }
}

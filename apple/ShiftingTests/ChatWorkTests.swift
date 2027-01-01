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
@testable import Shifting
import ShiftingSync
import Testing

private let jane = GitHubUser(id: 1002, login: "jane-example")
private let sam = GitHubUser(id: 1003, login: "sam-example")
private let lee = GitHubUser(id: 1005, login: "lee-example")
private let talk = UUID(uuidString: "0B1C2D3E-1111-4222-8333-000000000001") ?? UUID()
private let minute: Int64 = 60000
private let noon: Int64 = 1_800_000_000_000
private let commit = "8be21f0" + String(repeating: "3", count: 33)

/// Times are minutes after noon.
private func step(_ what: ChatWork.What, _ at: Int64, count: Int? = nil, added: Int? = nil, removed: Int? = nil, took: Int64? = nil, passed: Bool? = nil, commit: String? = nil,
                  verdict: ChatWork.Verdict? = nil) -> ChatWork.Step
{
  .init(what: what, at: noon + at * minute, count: count, added: added, removed: removed, took: took.map { $0 * minute }, passed: passed, commit: commit, verdict: verdict)
}

private func work(_ kind: ChatWork.Kind = .fix, _ steps: [ChatWork.Step] = [], now: ChatWork.What? = nil, since: Int64 = 0, end: ChatWork.How? = nil, at: Int64 = 0, away: Int64? = nil, comments: [Int64] = [42],
                  whom: [Int64] = [jane.id], agent: Bool = true, again: Bool = false) -> ChatWork
{
  ChatWork(kind: kind, pull: "owner/repo#41", comments: kind == .fix ? comments : [], whom: whom, agent: agent, again: again, steps: [step(.start, 0)] + steps, now: now.map { .init(what: $0, since: noon + since * minute) },
           end: end.map { .init(how: $0, at: noon + at * minute) }, awaySince: away.map { noon + $0 * minute })
}

private let pushed = work(.fix, [step(.push, 30, count: 1, commit: commit)], end: .done, at: 30)

private func words(_ work: ChatWork, from: GitHubUser = sam, to: GitHubUser = jane) -> ChatWorkWords {
  ChatWorkWords(from: from, work: work, you: to.id, others: [jane, sam, lee].filter { $0.id != to.id })
}

private func message(_ number: Int, from: GitHubUser = sam, text: String = "", at: Int64, _ work: ChatWork? = nil) -> ChatMessage {
  ChatMessage(id: UUID(uuidString: String(format: "3F2504E0-4F89-41D3-9A0C-%012d", number)) ?? UUID(), number: number, change: number, from: from, text: text, sentAt: noon + at * minute,
              editedAt: work.map { $0.end?.at ?? $0.now?.since ?? noon }, work: work)
}

private func state(_ messages: [ChatMessage], topic: Bool = false, unread: Int = 0, muted: Bool = false) -> ChatState {
  var state = ChatState()
  state.startRun()
  state.apply(.state(ChatPeople(privacy: ChatPrivacy(messages: .shared, requests: .anyone, findable: true, receipts: true), notifications: ChatNotifications(direct: true, mentions: true, groups: false, showText: false),
                                friends: [ChatPerson(github: sam, shared: 2)], incoming: [], outgoing: [], blocked: [], work: true)))
  state.apply(.conversation(ChatStanding(id: talk, status: .open, members: [.init(github: jane, read: 0)] + (topic ? [] : [.init(github: sam)]), topic: topic ? .init(group: talk, name: "General", last: 9) : nil,
                                         unread: unread, mentions: 0, muted: muted)))
  state.apply(.messages(ChatPage(conversation: talk, messages: messages, gap: false)))
  state.apply(.caughtUp)
  return state
}

struct ChatWorkTests {
  @Test func saysWhoseItIsAndWhatItsAboutToEachWhoReadsIt() {
    let fix = work(.fix, [step(.read, 1)], now: .read)
    #expect(words(fix).who == "sam-example’s agent" && words(fix).about == "Fixes your comment" && words(fix).aboutInFull == "Fixes your comment on")
    #expect(words(fix, to: sam).who == "Your agent" && words(fix, to: sam).about == "Fixes a review comment" && words(fix, to: sam).aboutInFull == "Fixes jane-example’s comment on")
    #expect(words(pushed).about == "Fixed your comment")
    // Nobody else has it before it's pushed.
    #expect(words(work(end: .done)).about == "Fixes your comment" && words(work(end: .done)).rest?.words == "Done. Nothing was changed.")
    #expect(words(work(.fix, [step(.change, 9, count: 2)], end: .done)).rest?.words == "Done. Not pushed yet.")
    #expect(words(work(comments: [1, 2]), to: lee).aboutInFull == "Fixes jane-example’s 2 comments on")
    let review = work(.review, now: .person, whom: [sam.id], again: true)
    #expect(words(review, from: jane, to: sam).who == "jane-example’s review" && words(review, from: jane, to: sam).about == "What changed in #41")
    #expect(words(review, from: jane, to: sam).aboutInFull == "Looks at what changed in #41" && words(work(.check)).aboutInFull == "Fixes a failed check on #41")
  }

  @Test func saysEachStepAndWhatGoesOnNow() {
    let said = [step(.start, 0), step(.read, 1, count: 7), step(.change, 2, count: 1), step(.wait, 3, took: 4), step(.test, 4, passed: false), step(.push, 5, count: 2)].map { words(work()).said($0) }
    #expect(said == ["Started", "Read 7 files", "Changed 1 file", "Waited for sam-example, 4 min", "Tests failed", "Pushed 2 commits"])
    #expect(words(work(), to: sam).said(step(.wait, 3)) == "Waited for you" && words(work()).said(step(.other, 3)) == nil)
    let at = Date(timeIntervalSince1970: Double(noon) / 1000 + 14 * 60)
    #expect(words(work(now: .wait, since: 12)).now(at) == "Waiting for sam-example, 2 min" && words(work(now: .wait, since: 14), to: sam).now(at) == "Waiting for you")
    let review = work(.review, [step(.read, 1, count: 5), step(.check, 2)], now: .person, whom: [sam.id], again: true)
    #expect(words(review, from: jane, to: sam).now() == "Going through its points" && words(review, from: jane, to: sam).now(inFull: true) == "jane-example goes through them")
    #expect(words(review, from: jane, to: sam).said(step(.read, 1, count: 5)) == "The agent read what changed in 5 files")
    #expect(work(now: .test).time(now: at) == "14 min" && work(now: .test).time(now: Date(timeIntervalSince1970: Double(noon) / 1000 + 20)).isEmpty)
  }

  @Test func neverLooksBusyWhereNothingGoesOn() {
    let clock = { (at: Int64) in ChatTime.clock(Date(milliseconds: noon + at * minute)) }
    #expect(words(work(now: .test, away: 10)).rest?.words == "Paused since \(clock(10)). sam-example’s Mac is asleep or offline." && !work(now: .test, away: 10).goesOn)
    #expect(words(work(end: .failed)).rest?.words == "Didn’t finish. Nothing was pushed." && words(work(end: .stopped)).rest?.words == "Stopped by sam-example. Nothing was pushed.")
    #expect(words(work(end: .unshared, at: 7)).rest?.words == "sam-example stopped sharing at \(clock(7))." && words(work(now: .read)).rest == nil)
    let asked = work(.review, [step(.post, 9, count: 2, verdict: .changes)], end: .done, whom: [sam.id])
    #expect(words(asked, from: jane, to: sam).rest?.words == "Asked for changes, 2 comments" && words(asked, from: jane, to: sam).rest?.mark == .changes)
  }

  /// A server of a later version may know of more.
  @Test func readsWordsItDoesNotKnowAsThePlainestOnes() throws {
    let json = #"{"kind":"deploy","pull":"owner/repo#41","comments":[],"whom":[],"agent":true,"again":false,"steps":[{"what":"start","at":1},{"what":"deploy","at":2}],"now":{"what":"deploy","since":2}}"#
    let read = try JSONDecoder().decode(ChatWork.self, from: Data(json.utf8))
    #expect(read.kind == .task && words(read).now() == "Working" && words(read).about == "Works on #41" && read.item == ChatItem(repository: "owner/repo", number: 41))
  }

  @Test func standsInTheListWhileItGoesOnAndForHowItEndedUntilSomethingIsSaid() throws {
    func row(_ messages: [ChatMessage], topic: Bool = false) throws -> (String, ChatWorkWords.Tone?, Date?) {
      let state = state(messages, topic: topic)
      let row = try #require(topic ? nil : state.list(.all, typed: "").first)
      return (row.preview, row.tone, row.at)
    }
    let going = message(2, at: 0, work(now: .test, since: 16)), words = message(3, from: jane, text: "No rush.", at: 18)
    // Going on it stands before words said since; since when it does is its last step's time.
    let live = try row([message(1, text: "On it.", at: -1), going, words])
    #expect(live.0 == "Agent is running the tests" && live.1 == .going && live.2 == Date(milliseconds: noon + 16 * minute))
    #expect(try row([message(2, at: 0, work(now: .wait, since: 5)), words]).1 == .waits)
    // Ended after the last words it's news; said something since, those are.
    #expect(try row([message(2, at: 0, pushed), words]).0 == "Agent fixed your comment" && row([message(2, at: 0, pushed), words]).1 == .done)
    #expect(try row([message(2, at: 0, pushed), message(3, from: jane, text: "Thanks!", at: 40)]).0 == "You: Thanks!")
    #expect(try row([message(2, at: 0, work(now: .test, away: 10)), words]).0 == "You: No rush.")
    // It never counts as new.
    let rows = ChatRow.rows([going], outbox: [], me: jane, readTo: 0)
    #expect(rows.first?.isNew == false)
    // In a group words stand there, and work only where nothing was said, with whose it is.
    #expect(try state([going], topic: true).preview(#require(state([going], topic: true).conversations[talk])) == "sam-example: Agent is running the tests")
    #expect(try state([message(1, text: "On it.", at: -1), going], topic: true).preview(#require(state([message(1, text: "On it.", at: -1), going], topic: true).conversations[talk])) == "sam-example: On it.")
  }

  @MainActor @Test func onlyWhatCameOfItTellsWhomItWasFor() {
    let before = state([message(2, at: 0, work(now: .push))])
    func news(_ work: ChatWork, from known: ChatState? = nil, muted: Bool = false) -> [String] {
      var before = known ?? before
      if muted {
        before.apply(.conversation(ChatStanding(id: talk, status: .open, members: [.init(github: jane), .init(github: sam)], unread: 0, mentions: 0, muted: true)))
      }
      let page = ChatPage(conversation: talk, messages: [message(2, at: 0, work)], gap: false)
      var after = before
      after.apply(.messages(page))
      #expect(Chats.wanted(before, after, page) == nil, "It isn't a message")
      return Chats.news(before, after, page).map { "\($0.from): \($0.text)" }
    }
    #expect(news(pushed) == ["sam-example’s agent: Fixed your comment and pushed 1 commit to #41"])
    #expect(news(work(now: .test)).isEmpty && news(work(end: .done)).isEmpty && news(work(end: .failed)).isEmpty && news(pushed, muted: true).isEmpty)
    // Not twice, and not to someone it wasn't for.
    #expect(news(pushed, from: state([message(2, at: 0, pushed)])).isEmpty)
    #expect(news(work(.fix, [step(.push, 30, count: 1)], end: .done, whom: [lee.id])).isEmpty)
  }

  @Test func whatACardSaysIsNoLineOfItsOwn() {
    func at(_ minutes: Int64) -> Date {
      Date(milliseconds: noon + minutes * minute)
    }
    let messages = [message(1, text: "See owner/repo#41", at: -40), message(2, at: 0, pushed), message(3, from: jane, at: 31, work(.review, [step(.post, 40, verdict: .approved)], end: .done, at: 40))]
    let verdicts = [HostingVerdict(kind: .pushed, actor: "sam-example", at: at(-30)), .init(kind: .pushed, actor: "sam-example", at: at(-20)), .init(kind: .failed, actor: "", at: at(-10), checks: ["test (node 22)"]),
                    .init(kind: .pushed, actor: "sam-example", at: at(30)), .init(kind: .approved, actor: "jane-example", at: at(40)), .init(kind: .merged, actor: "sam-example", at: at(50))]
    let lines = ChatReview.happened(to: ChatReview.mentions(in: messages, topic: nil)) { _ in verdicts }
    // Pushes in a row are one line, where the last one was.
    #expect(lines.map(\.verdict.commits) == [2, 1, 1, 1, 1] && lines.first?.verdict.at == at(-20))
    #expect(lines.filter { !$0.isSaid(by: messages) }.map(\.verdict.kind) == [.pushed, .failed, .merged])
  }

  /// GitHub itself only says how the checks stand now.
  @MainActor @Test func remembersThatChecksFailedUntilTheyPassAgain() {
    let github = ChatGitHub(), store = AppStore(), item = ChatItem(repository: "owner/repo", number: 41)
    func see(_ failing: [String], at: Int64, pending: Int = 0) {
      github.seeChecks(item.key, HostingItem(title: "", author: "", state: .open, updatedAt: .now, checks: CheckCounts(passed: 3, failed: failing.count, pending: pending), failing: failing, checkedAt: Date(milliseconds: noon + at * minute)))
    }
    func lines() -> [String] {
      github.verdicts(item, store: store).map { "\($0.kind) \($0.checks.joined(separator: ", ")) \(Int64($0.at.timeIntervalSince1970 * 1000 - Double(noon)) / minute)" }
    }
    see([], at: 1)
    #expect(lines().isEmpty)
    see(["test"], at: 5)
    see(["test", "lint"], at: 9)
    #expect(lines() == ["failed test, lint 5"])
    see([], at: 12, pending: 1)
    #expect(lines().count == 1)
    see([], at: 14)
    #expect(lines() == ["failed test, lint 5", "passed  14"])
  }

  @Test func sharesWithAChatAsItWasLastLeft() throws {
    let name = "chat-sharing-\(UUID())", defaults = try #require(UserDefaults(suiteName: name))
    defer { defaults.removePersistentDomain(forName: name) }
    let owner = CompanionServer.ChatEnrollment(server: "chat.example.com", account: UUID(), github: 1, device: UUID(), joinedAt: 1)
    let choice = ChatSharing(owner: owner, conversation: talk)
    #expect(!choice.isOn(defaults))
    choice.keep(true, defaults)
    #expect(choice.isOn(defaults))
    #expect(!ChatSharing(owner: owner, conversation: UUID()).isOn(defaults))
    #expect(!ChatSharing(owner: .init(server: "other.example.com", account: owner.account, github: owner.github, device: owner.device, joinedAt: owner.joinedAt), conversation: talk).isOn(defaults))
    #expect(!ChatSharing(owner: .init(server: owner.server, account: UUID(), github: owner.github, device: owner.device, joinedAt: owner.joinedAt), conversation: talk).isOn(defaults))
    #expect(!ChatSharing(owner: .init(server: owner.server, account: owner.account, github: owner.github, device: owner.device, joinedAt: 2), conversation: talk).isOn(defaults))
    choice.keep(false, defaults)
    #expect(!choice.isOn(defaults))
    // Only where the pull request was mentioned, and the server shows it.
    let item = ChatItem(repository: "Owner/Repo", number: 41)
    var held = state([message(1, text: "See owner/repo#41", at: 0)])
    #expect(held.chat(about: item)?.id == talk && held.chat(about: ChatItem(repository: "owner/repo", number: 7)) == nil && held.person(named: "SAM-example", in: talk)?.id == sam.id)
    held.people?.work = nil
    #expect(held.chat(about: item) == nil)
  }
}

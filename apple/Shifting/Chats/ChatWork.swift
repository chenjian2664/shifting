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
import ShiftingSync

/// A word of a newer version reads as the plainest one here.
protocol ChatWord: RawRepresentable, Codable, Equatable where RawValue == String {
  static var plain: Self { get }
}

extension ChatWord {
  init(from decoder: any Decoder) throws {
    self = try Self(rawValue: decoder.singleValueContainer().decode(String.self)) ?? .plain
  }
}

/// How far someone's work on a pull request is, as their Mac tells it. It holds no words, no command and no file's name: what it's about, each app
/// reads on GitHub itself.
struct ChatWork: Codable, Equatable {
  enum Kind: String, ChatWord {
    case fix, check, review, task

    static let plain = Self.task
  }

  enum What: String, ChatWord {
    case start, read, change, test, run, wait, check, person, push, post
    /// One this version doesn't know: it's at work.
    case other

    static let plain = Self.other
  }

  enum Verdict: String, ChatWord {
    case approved, changes, commented

    static let plain = Self.commented
  }

  enum How: String, ChatWord {
    case done, failed, stopped, unshared

    static let plain = Self.done
  }

  struct Step: Codable, Equatable {
    let what: What
    let at: Int64
    var count: Int?
    var added: Int?
    var removed: Int?
    var took: Int64?
    var passed: Bool?
    var commit: String?
    var verdict: Verdict?
  }

  struct Now: Codable, Equatable {
    let what: What
    let since: Int64
  }

  struct End: Codable, Equatable {
    let how: How
    let at: Int64
  }

  let kind: Kind
  /// As owner/repo#12.
  let pull: String
  /// The GitHub IDs of the review comments it fixes, and of whom it's for.
  let comments: [Int64]
  let whom: [Int64]
  let agent: Bool
  let again: Bool
  var steps: [Step]
  var now: Now?
  var end: End?
  /// Since when its Mac is gone, as the server saw it.
  var awaySince: Int64?

  var item: ChatItem {
    let parts = pull.split(separator: "#")
    return ChatItem(repository: String(parts.first ?? ""), number: parts.last.flatMap { Int($0) } ?? 0)
  }

  func step(_ what: What) -> Step? {
    steps.first { $0.what == what }
  }

  /// What came of it for the others: it pushed, or its review was posted.
  var came: Step? {
    end?.how == .done ? step(.post) ?? step(.push) : nil
  }

  /// It ended at once or goes on; one whose Mac is gone rests.
  var goesOn: Bool {
    now != nil && awaySince == nil
  }

  /// For how long it's been at it, or was.
  func time(now date: Date = .now) -> String {
    Self.lasted((end?.at ?? awaySince ?? Int64(date.timeIntervalSince1970 * 1000)) - (steps.first?.at ?? 0)) ?? ""
  }

  /// Nil in its first minute.
  static func lasted(_ milliseconds: Int64) -> String? {
    milliseconds < 60000 ? nil : Feed.span(Double(milliseconds) / 1000)
  }
}

/// What someone's work says to whoever reads it, in the same words as the Mac's `work.ts`, shorter where there's less room.
struct ChatWorkWords {
  enum Mark {
    case done, failed, stopped, unshared, away, changes, commented
  }

  enum Tone {
    /// It moves, it waits for someone else, it waits for you, something came of it, or it rests.
    case going, waits, needs, done, rests
  }

  let from: GitHubUser
  let work: ChatWork
  let you: Int64
  /// The others here, whom it may be for.
  var others: [GitHubUser] = []

  var mine: Bool {
    from.id == you
  }

  private var number: String {
    "#\(work.item.number)"
  }

  /// Until it's pushed nobody else has it.
  private var pushed: Bool {
    work.end?.how == .done && work.step(.push) != nil
  }

  var who: String {
    if work.kind == .review || !work.agent {
      return mine ? String(localized: "Your review") : String(localized: "\(from.login)’s review")
    }
    return mine ? String(localized: "Your agent") : String(localized: "\(from.login)’s agent")
  }

  /// What it's about on its card, where only what matters to its reader has room.
  var about: String {
    switch work.kind {
    case .review: work.again ? String(localized: "What changed in \(number)") : String(localized: "Looks at \(number)")
    case .task: pushed ? String(localized: "Worked on \(number)") : String(localized: "Works on \(number)")
    case .check: pushed ? String(localized: "Fixed a failed check") : String(localized: "Fixes a failed check")
    case .fix where work.comments.count > 1: pushed ? String(localized: "Fixed \(work.comments.count) comments") : String(localized: "Fixes \(work.comments.count) comments")
    case .fix where work.whom.contains(you): pushed ? String(localized: "Fixed your comment") : String(localized: "Fixes your comment")
    case .fix: pushed ? String(localized: "Fixed a review comment") : String(localized: "Fixes a review comment")
    }
  }

  /// The same with all it can say, but for a fix's place in the code, which stands after it.
  var aboutInFull: String {
    switch work.kind {
    case .review: work.again ? String(localized: "Looks at what changed in \(number)") : String(localized: "Looks at \(number)")
    case .task: about
    case .check: pushed ? String(localized: "Fixed a failed check on \(number)") : String(localized: "Fixes a failed check on \(number)")
    case .fix:
      if work.whom.count == 1, !work.whom.contains(you), let author = others.first(where: { work.whom.contains($0.id) })?.login {
        if work.comments.count > 1 {
          pushed ? String(localized: "Fixed \(author)’s \(work.comments.count) comments on") : String(localized: "Fixes \(author)’s \(work.comments.count) comments on")
        } else {
          pushed ? String(localized: "Fixed \(author)’s comment on") : String(localized: "Fixes \(author)’s comment on")
        }
      } else {
        String(localized: "\(about) on")
      }
    }
  }

  /// What was done, as a line of its own; nil for what this version has no words for.
  func said(_ step: ChatWork.Step) -> String? {
    let review = work.kind == .review
    switch step.what {
    case .start: return String(localized: "Started")
    case .read:
      guard let count = step.count else { return review ? String(localized: "The agent read the change") : String(localized: "Read the code") }
      return review ? work.again ? String(localized: "The agent read what changed in \(Self.files(count))") : String(localized: "The agent read \(Self.files(count))") : String(localized: "Read \(Self.files(count))")
    case .change: return step.count.map { String(localized: "Changed \(Self.files($0))") } ?? String(localized: "Changed the code")
    case .test: return step.passed.map { $0 ? String(localized: "Tests passed") : String(localized: "Tests failed") } ?? String(localized: "Ran the tests")
    case .run: return String(localized: "Ran a command")
    case .wait:
      let waited = mine ? String(localized: "Waited for you") : String(localized: "Waited for \(from.login)")
      let often = step.count.flatMap { $0 > 1 ? String(localized: "\(waited) \($0) times") : nil } ?? waited
      return step.took.flatMap(ChatWork.lasted).map { "\(often), \($0)" } ?? often
    case .check: return String(localized: "The agent checked its points")
    case .person: return mine ? String(localized: "You went through them") : String(localized: "\(from.login) went through them")
    case .push: return step.count.map { String(localized: "Pushed \(Self.commits($0))") } ?? String(localized: "Pushed its work")
    case .post:
      let verdict = switch step.verdict ?? .commented {
      case .approved: String(localized: "Approved")
      case .changes: String(localized: "Asked for changes")
      case .commented: String(localized: "Commented")
      }
      return step.count.map { "\(verdict), \($0 == 1 ? String(localized: "1 comment") : String(localized: "\($0) comments"))" } ?? verdict
    case .other: return nil
    }
  }

  /// What goes on now; `inFull` after its steps so far, which name what the last one is about.
  func now(_ date: Date = .now, inFull: Bool = false) -> String {
    guard let now = work.now else { return "" }
    let review = work.kind == .review
    switch now.what {
    case .wait:
      let waits = mine ? String(localized: "Waiting for you") : String(localized: "Waiting for \(from.login)")
      return ChatWork.lasted(Int64(date.timeIntervalSince1970 * 1000) - now.since).map { "\(waits), \($0)" } ?? waits
    case .person where !work.agent: return inFull ? mine ? String(localized: "You read the change") : String(localized: "\(from.login) reads the change") : String(localized: "Reading the change")
    case .person where !inFull: return String(localized: "Going through its points")
    case .person: return mine ? String(localized: "You go through them") : String(localized: "\(from.login) goes through them")
    case .check: return String(localized: "The agent checks its points")
    case .read: return review ? String(localized: "The agent reads the change") : String(localized: "Reading the code")
    case .change: return String(localized: "Changing the code")
    case .test: return String(localized: "Running the tests")
    case .run: return String(localized: "Running a command")
    case .push: return String(localized: "Pushing its work")
    case .start, .post, .other: return String(localized: "Working")
    }
  }

  /// How it stands where nothing goes on: that it ended, or waits for its Mac. Nil while it does.
  var rest: (mark: Mark, words: String)? {
    guard let end = work.end else {
      return work.awaySince.map { since in
        let time = ChatTime.clock(Date(milliseconds: since))
        return (.away, mine ? String(localized: "Paused since \(time). Your Mac is asleep or offline.") : String(localized: "Paused since \(time). \(from.login)’s Mac is asleep or offline."))
      }
    }
    let nothing = work.kind == .review || work.step(.push) != nil ? "" : " " + String(localized: "Nothing was pushed.")
    switch end.how {
    case .done:
      if let post = work.step(.post) {
        return (post.verdict == .approved ? .done : post.verdict == .changes ? .changes : .commented, said(post) ?? "")
      }
      // An agent may only have asked something, or found nothing to fix.
      return (.done, pushed ? String(localized: "Pushed") : work.step(.change) == nil ? String(localized: "Done. Nothing was changed.") : String(localized: "Done. Not pushed yet."))
    case .failed: return (.failed, (work.kind == .review ? String(localized: "The agent didn’t finish.") : String(localized: "Didn’t finish.")) + nothing)
    case .stopped:
      return (.stopped, work.kind == .review ? String(localized: "Ended without a review.") : (mine ? String(localized: "You stopped it.") : String(localized: "Stopped by \(from.login).")) + nothing)
    case .unshared:
      let time = ChatTime.clock(Date(milliseconds: end.at))
      return (.unshared, mine ? String(localized: "You stopped sharing at \(time).") : String(localized: "\(from.login) stopped sharing at \(time)."))
    }
  }

  /// All of it on one line, for the list of chats.
  var line: (words: String, tone: Tone) {
    let agent = mine ? String(localized: "Your agent") : String(localized: "Agent")
    if let end = work.end {
      switch end.how {
      case .unshared: return (mine ? String(localized: "You stopped sharing progress on \(number)") : String(localized: "Stopped sharing progress on \(number)"), .rests)
      case .failed: return (String(localized: "\(agent) didn’t finish"), .rests)
      case .stopped where work.kind == .review: return (mine ? String(localized: "Your review of \(number) ended") : String(localized: "Review of \(number) ended"), .rests)
      case .stopped: return (String(localized: "\(agent) was stopped"), .rests)
      case .done: break
      }
      if let post = work.step(.post) {
        let words = switch post.verdict ?? .commented {
        case .approved: String(localized: "Approved \(number)")
        case .changes: String(localized: "Asked for changes on \(number)")
        case .commented: String(localized: "Commented on \(number)")
        }
        return (mine ? String(localized: "You: \(words)") : words, post.verdict == .approved ? .done : .rests)
      }
      guard pushed else {
        return (work.step(.change) == nil ? String(localized: "\(agent) is done, nothing changed") : String(localized: "\(agent) is done, not pushed yet"), .rests)
      }
      guard work.kind == .fix else { return (String(localized: "\(agent) pushed to \(number)"), .done) }
      return (work.comments.count > 1 ? String(localized: "\(agent) fixed \(work.comments.count) comments")
        : work.whom.contains(you) ? String(localized: "\(agent) fixed your comment") : String(localized: "\(agent) fixed a comment"), .done)
    }
    if work.awaySince != nil {
      return (work.agent ? String(localized: "\(agent) is paused") : mine ? String(localized: "Your review is paused") : String(localized: "Review is paused"), .rests)
    }
    switch work.now?.what {
    case .wait: return mine ? (String(localized: "Your agent waits for you"), .needs) : (String(localized: "Agent waits for an answer"), .waits)
    case .person where !work.agent: return (mine ? String(localized: "You read the change") : String(localized: "Reads \(number)"), .going)
    case .person: return (mine ? String(localized: "You go through the agent’s points") : String(localized: "Goes through the agent’s points"), .going)
    case .check where work.kind == .review: return (String(localized: "\(agent) checks its points"), .going)
    case _ where work.kind == .review: return (String(localized: "\(agent) reads the change"), .going)
    case .read: return (String(localized: "\(agent) is reading the code"), .going)
    case .change: return (String(localized: "\(agent) is changing the code"), .going)
    case .test: return (String(localized: "\(agent) is running the tests"), .going)
    case .run: return (String(localized: "\(agent) is running a command"), .going)
    case .push: return (String(localized: "\(agent) is pushing its work"), .going)
    default: return (String(localized: "\(agent) is working"), .going)
    }
  }

  /// All of it on one line where it's quoted or pinned: whose it is, and how it stands.
  var quote: String {
    "\(who): \(pushed ? work.step(.push)?.commit.map { String(localized: "Pushed \(String($0.prefix(7)))") } ?? String(localized: "Pushed") : rest?.words ?? now())"
  }

  private static func files(_ count: Int) -> String {
    count == 1 ? String(localized: "1 file") : String(localized: "\(count) files")
  }

  static func commits(_ count: Int) -> String {
    count == 1 ? String(localized: "1 commit") : String(localized: "\(count) commits")
  }

  /// What came of it, told of `before`, for whom it was: who did what, as the server's own notifications say it. Nil while it goes on, and where
  /// nothing was pushed or posted.
  func news(since before: ChatWork?) -> (from: String, text: String)? {
    guard let step = work.came, work.whom.contains(you), before?.came != step else { return nil }
    if step.what == .post {
      let words = switch step.verdict ?? .commented {
      case .approved: String(localized: "Approved \(number)")
      case .changes: String(localized: "Asked for changes on \(number)")
      case .commented: String(localized: "Reviewed \(number)")
      }
      return (from.login, step.count.map { "\(words): \($0 == 1 ? String(localized: "1 comment") : String(localized: "\($0) comments"))" } ?? words)
    }
    let commits = step.count.map(Self.commits) ?? String(localized: "new commits")
    let text = work.kind != .fix ? String(localized: "Pushed \(commits) to \(number)")
      : work.comments.count > 1 ? String(localized: "Fixed \(work.comments.count) comments and pushed \(commits) to \(number)") : String(localized: "Fixed your comment and pushed \(commits) to \(number)")
    return (work.agent ? String(localized: "\(from.login)’s agent") : from.login, text)
  }
}

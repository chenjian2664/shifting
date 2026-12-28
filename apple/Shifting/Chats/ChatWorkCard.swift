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
import ShiftingSync
import SwiftUI

/// Whose work it is: an agent's face, with its provider's mark at the corner where it's your own, or a reviewer with their agent's.
struct ChatWorkFace: View {
  let words: ChatWorkWords
  /// The agent your own work runs on.
  var agent: String?
  var size: CGFloat = 32
  @ScaledMetric private var scale: CGFloat = 1

  var body: some View {
    let side = size * scale
    Group {
      if words.work.kind != .review, words.work.agent {
        Image("Bot-dev").resizable().frame(width: side, height: side).clipShape(Circle())
          .overlay(alignment: .bottomTrailing) {
            if let agent, AgentMark.brand(agent) != nil {
              AgentMark(agent: agent, size: size * 0.36).padding(side * 0.07).background(Slate.card, in: Circle()).offset(x: side * 0.14, y: side * 0.07)
            }
          }
      } else {
        Avatar(repository: "", login: words.from.login, size: size)
          .overlay(alignment: .bottomTrailing) {
            if words.work.agent {
              Image("Bot-reviewer").resizable().frame(width: side * 0.56, height: side * 0.56).background(Slate.card, in: Circle()).clipShape(Circle()).offset(x: side * 0.14, y: side * 0.14)
            }
          }
      }
    }
    .accessibilityHidden(true)
  }
}

extension ChatWork.What {
  var icon: String {
    switch self {
    case .start, .other: "circle-play"
    case .read: "book-open"
    case .change: "pencil"
    case .test: "flask-conical"
    case .run: "square-terminal"
    case .wait: "hand"
    case .check: "list-checks"
    case .person: "user"
    case .push: "git-commit-horizontal"
    case .post: "message-square"
    }
  }
}

extension ChatWorkWords.Mark {
  var icon: (name: String, color: Color) {
    switch self {
    case .done: ("circle-check", Slate.successText)
    case .failed: ("circle-x", Slate.destructive)
    case .stopped: ("circle-stop", Slate.mutedForeground)
    case .unshared: ("eye-off", Slate.mutedForeground)
    case .away: ("moon", Slate.mutedForeground)
    case .changes: ("file-diff", Slate.destructive)
    case .commented: ("message-square", Slate.mutedForeground)
    }
  }
}

/// How far someone's work on a pull request is, in their message's place: whose it is and what it's about, then the steps so far and what goes on
/// now. A tap shows each step with its time.
struct ChatWorkCard: View {
  @Environment(Chats.self) private var chats
  @Environment(AppStore.self) private var store
  @Environment(CompanionSyncService.self) private var sync
  @Environment(Overlays.self) private var overlays
  @Environment(Shell.self) private var shell
  @Environment(\.dynamicTypeSize) private var typeSize
  let message: ChatMessage
  let words: ChatWorkWords
  let conversation: UUID

  var body: some View {
    let work = words.work
    let shape = RoundedRectangle(cornerRadius: Slate.insetRadius)
    // Your own work's task, where this iPhone knows of it.
    let task = words.mine && work.kind != .review ? store.task(on: work.item) : nil
    let answers = task != nil && work.goesOn && work.now?.what == .wait
    TimelineView(.periodic(from: .now, by: work.goesOn ? 15 : 3600)) { time in
      VStack(spacing: 0) {
        // The largest text gets the whole width.
        let big = typeSize.isAccessibilitySize
        let head = big ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 12))
        head {
          ChatWorkFace(words: words, agent: task?.agent)
          VStack(alignment: .leading, spacing: 0) {
            Text(words.who).slateText(.ui).foregroundStyle(Slate.foreground).lineLimit(big ? nil : 1)
            Text(!words.mine && chats.github.isClosed(work.item) ? String(localized: "On a pull request you can’t open") : words.about).slateCaption().lineLimit(big ? nil : 1)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          HStack(spacing: 4) {
            Text(work.time(now: time.date)).monospacedDigit().fixedSize()
            DesignIcon("chevron-down", size: 16)
          }
          .slateCaption()
        }
        .padding(.leading, 12).padding(.trailing, 10).padding(.vertical, 10)
        SlateDivider()
        HStack(spacing: 8) {
          if let rest = words.rest {
            DesignIcon(rest.mark.icon.name, size: 16).foregroundStyle(rest.mark.icon.color)
            ended(rest.words)
          } else {
            if answers {
              // Beside the button there's no room for the steps.
              DesignIcon("hand", size: 16).foregroundStyle(Slate.warningText)
            } else {
              ChatWorkTrail(work: work, needs: words.mine && work.now?.what == .wait, short: big)
            }
            Text(words.now(time.date)).foregroundStyle(Slate.foreground)
          }
          Spacer(minLength: 0)
          if let task, answers {
            Button("Answer") { shell.open(task: task) }.buttonStyle(SlateButtonStyle()).fixedSize()
          }
        }
        .slateText(.muted).multilineTextAlignment(.leading)
        .padding(.leading, 14).padding(.trailing, 8).padding(.vertical, 6).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
      }
    }
    .background(Slate.card, in: shape).overlay { shape.strokeBorder(Slate.border, lineWidth: 1) }.contentShape(Rectangle())
    .onTapGesture { open() }
    .accessibilityElement(children: .contain).accessibilityAction(named: "Show the steps") { open() }
    .task(id: work.item.key) {
      guard !store.isPreview, !chats.isSample else { return }
      await chats.github.read(work.item, threads: !work.comments.isEmpty, with: ChatGitHub.client(sync))
    }
  }

  private func open() {
    overlays.sheet { ChatWorkSheet(id: message.id, conversation: conversation) }
  }

  /// How it ended, with the commit it pushed and whether the tests passed.
  @ViewBuilder private func ended(_ said: String) -> some View {
    if words.work.came?.what == .push, let commit = words.work.step(.push)?.commit {
      FlowRow(spacing: 8, lineSpacing: 2) {
        Text(said).foregroundStyle(Slate.foreground).frame(minHeight: 20)
        HStack(spacing: 4) {
          DesignIcon("git-commit-horizontal", size: 14)
          Text(verbatim: String(commit.prefix(7))).slateText(.diff).foregroundStyle(Slate.foreground)
        }
        .foregroundStyle(Slate.mutedForeground).padding(.horizontal, 6).frame(minHeight: 20).background(Slate.muted, in: RoundedRectangle(cornerRadius: 6))
        if let passed = words.work.step(.test)?.passed {
          Text(passed ? "Tests passed" : "Tests failed").foregroundStyle(Slate.mutedForeground).frame(minHeight: 20)
        }
      }
    } else {
      Text(said).foregroundStyle(Slate.foreground)
    }
  }
}

/// The steps so far as small icons, up to what goes on now.
private struct ChatWorkTrail: View {
  let work: ChatWork
  /// It waits for you.
  let needs: Bool
  /// Only what goes on now, where there's no room for the steps.
  let short: Bool

  var body: some View {
    let before = work.steps.enumerated().filter { $0.offset < work.steps.count - 1 || $0.element.what != work.now?.what }.map(\.element.what)
    HStack(spacing: 4) {
      ForEach(Array((short ? [] : before).enumerated()), id: \.offset) { _, what in
        DesignIcon(what.icon, size: 14)
        Rectangle().fill(Slate.border).frame(width: 8, height: 1)
      }
      if work.now?.what == .wait {
        DesignIcon("hand", size: 14).foregroundStyle(needs ? Slate.warningText : Slate.mutedForeground)
      } else {
        Spinner(size: 14, color: Slate.foreground)
      }
    }
    .foregroundStyle(Slate.mutedForeground).fixedSize()
    .accessibilityElement(children: .ignore).accessibilityLabel(before.count == 1 ? String(localized: "1 step so far") : String(localized: "\(before.count) steps so far"))
  }
}

/// Each step of someone's work with its time, as it goes on.
struct ChatWorkSheet: View {
  @Environment(Chats.self) private var chats
  @Environment(AppStore.self) private var store
  @Environment(Overlays.self) private var overlays
  @Environment(Shell.self) private var shell
  @Environment(\.openURL) private var openURL
  let id: UUID
  let conversation: UUID

  var body: some View {
    if let held = chats.state.conversations[conversation], let message = chats.state.message(id, in: conversation),
       let words = held.says(message, in: held.topic.flatMap { chats.state.groups[$0.group] })
    {
      let work = words.work
      let task = words.mine && work.kind != .review ? store.task(on: work.item) : nil
      TimelineView(.periodic(from: .now, by: work.goesOn ? 15 : 3600)) { time in
        VStack(alignment: .leading, spacing: 12) {
          HStack(spacing: 12) {
            ChatWorkFace(words: words, agent: task?.agent, size: 40)
            VStack(alignment: .leading, spacing: 2) {
              Text(words.who).slateText(.h4).foregroundStyle(Slate.foreground)
              about(words)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Text(work.time(now: time.date)).slateCaption().monospacedDigit().fixedSize()
          }
          .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
          SlateDivider()
          VStack(alignment: .leading, spacing: 0) {
            let lines = lines(words, now: time.date)
            ForEach(Array(lines.enumerated()), id: \.offset) { index, line in ChatWorkLine(line: line, last: index == lines.count - 1) }
          }
          if task != nil || !chats.github.isClosed(work.item) {
            SlateDivider()
          }
          if let task {
            Button("Open task") { leave { shell.open(task: task) } }.buttonStyle(SlateButtonStyle(kind: .outline, wide: true))
          }
          if !chats.github.isClosed(work.item), let url = work.item.pullURL {
            Button("Open pull request") { leave { openURL(url) } }.buttonStyle(SlateButtonStyle(kind: .outline, wide: true))
          }
        }
      }
    }
  }

  private func leave(_ open: () -> Void) {
    overlays.dismiss()
    open()
  }

  /// With where in the code a comment is that it fixes.
  @ViewBuilder private func about(_ words: ChatWorkWords) -> some View {
    let work = words.work
    if chats.github.isClosed(work.item) {
      Text("Works on a pull request you can’t open").slateCaption()
    } else if work.kind == .fix {
      let thread = work.comments.count == 1 ? chats.github.comment(work.item, id: work.comments[0])?.thread : nil
      let place = thread.map { thread in (thread.path.split(separator: "/").last.map(String.init) ?? thread.path) + ((thread.line ?? thread.originalLine).map { ":\($0)" } ?? "") }
      Text("\(words.aboutInFull) \(Text(verbatim: place ?? "#\(work.item.number)").font(place == nil ? nil : SlateText.diff.font))").slateCaption()
    } else {
      Text(words.aboutInFull).slateCaption()
    }
  }

  private func lines(_ words: ChatWorkWords, now: Date) -> [ChatWorkLine.Line] {
    let work = words.work
    let steps = work.steps.enumerated().filter { work.now == nil || $0.offset < work.steps.count - 1 || $0.element.what != work.now?.what }.map(\.element)
    var lines = steps.compactMap { step in
      words.said(step).map {
        ChatWorkLine.Line(icon: step.what.icon, color: step.passed == false ? Slate.destructive : Slate.mutedForeground, words: $0, added: step.added, removed: step.removed, at: ChatTime.clock(Date(milliseconds: step.at)))
      }
    }
    if let rest = words.rest {
      // What came of it is a step of its own already.
      if work.came == nil {
        lines.append(.init(icon: rest.mark.icon.name, color: rest.mark.icon.color, words: rest.words, at: ChatTime.clock(Date(milliseconds: work.end?.at ?? work.awaySince ?? 0))))
      }
    } else if work.now != nil {
      let waits = work.now?.what == .wait
      lines.append(.init(icon: waits ? "hand" : nil, color: waits && words.mine ? Slate.warningText : Slate.foreground, words: words.now(now, inFull: true), at: String(localized: "now")))
    }
    return lines
  }
}

private struct ChatWorkLine: View {
  struct Line {
    /// Nil for what goes on now.
    let icon: String?
    let color: Color
    let words: String
    var added: Int?
    var removed: Int?
    let at: String
  }

  let line: Line
  let last: Bool
  @ScaledMetric private var node: CGFloat = 24

  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      VStack(spacing: 2) {
        Group {
          if let icon = line.icon {
            DesignIcon(icon, size: 14).foregroundStyle(line.color)
          } else {
            Spinner(size: 14, color: line.color)
          }
        }
        .frame(width: node, height: node).background(Slate.muted, in: Circle())
        if !last {
          Rectangle().fill(Slate.border).frame(width: 1).frame(maxHeight: .infinity)
        }
      }
      Text("\(Text(line.words))\(changed(line.added, "+", Slate.successText))\(changed(line.removed, "−", Slate.destructive))").slateText(.muted).foregroundStyle(Slate.foreground)
        .padding(.top, 2).padding(.bottom, last ? 0 : 14).frame(maxWidth: .infinity, alignment: .leading)
      Text(line.at).slateCaption().monospacedDigit().fixedSize().padding(.top, 4)
    }
    .fixedSize(horizontal: false, vertical: true)
    .accessibilityElement(children: .combine)
  }

  private func changed(_ lines: Int?, _ sign: String, _ color: Color) -> Text {
    Text(verbatim: lines.map { "  \(sign)\($0)" } ?? "").font(SlateText.caption.font).foregroundStyle(color)
  }
}

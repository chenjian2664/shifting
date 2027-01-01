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

/// One message in a chat: who and when over a bubble with the words, then what it links, reactions, its thread and how it went. Yours
/// stands at the right, without a name. A hold on it opens what can be done with it.
struct ChatMessageRow: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(Chats.self) private var chats
  @Environment(AppStore.self) private var store
  let row: ChatRow
  let you: GitHubUser
  /// In a chat of two, not a group's.
  var between = false
  /// The message it answers; nil inside when that isn't held here.
  var quoted: ChatRow??
  /// Why it's kept from you, and why the message it answers is.
  var kept: String?
  var quotedKept: String?
  /// The other person has read up to here.
  var read = false
  /// Its thread has replies you haven't seen.
  var newReply = false
  /// Everyone in the group, whose names stand out.
  var named: Set<String> = []
  /// The chat it's in, where something can be started from it.
  var conversation: UUID?
  /// Only in a chat both sides opened.
  var canAct = false
  /// Opens its thread; nil where there are none.
  var openThread: (() -> Void)?
  /// The words it was found by, which are marked.
  var found: String?
  /// Just jumped to, so it stands out for a moment.
  var lit = false
  /// Goes to the message it answers or pinned.
  var go: (ChatMessage) -> Void = { _ in }
  /// Shows one of its files.
  var look: (ChatFile) -> Void = { _ in }
  /// How far its sender's work is, which it shows instead of words, and where.
  var work: (words: ChatWorkWords, conversation: UUID)?
  /// What the message it answers says, where that shows someone's work.
  var quotedWork: String?
  let hold: () -> Void

  /// As wide as the face, which grows with the text.
  @ScaledMetric private var face: CGFloat = 32
  /// What it was shown in spite of: once it's kept for another reason, such as a report, it's hidden again.
  @State private var shown: String?

  private var hidden: String? {
    kept == shown ? nil : kept
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if let day = row.day {
        ChatDivider(text: day)
      }
      if row.isNew {
        ChatDivider(text: String(localized: "New"), new: true)
      }
      if let review = row.review {
        ChatReviewRow(review: review, you: you.login)
      } else if let event = row.message?.event {
        line(event)
      } else {
        message
      }
    }
  }

  @ViewBuilder private func line(_ event: ChatMessage.Event) -> some View {
    let icon = switch event {
    case .joined, .added: "user-plus"
    case .left, .removed: "user-minus"
    case .renamed: "pencil"
    case .pinned: "pin"
    }
    let line = ChatLine(icon: icon, at: row.sentAt) { Text(row.message?.eventText(you: you, between: between) ?? "") }.accessibilityElement(children: .combine)
    if let pinned = quoted??.message {
      Button { go(pinned) } label: { line }.buttonStyle(.plain)
    } else {
      line
    }
  }

  private var mine: Bool {
    row.from.id == you.id
  }

  private var message: some View {
    let side = mine ? HorizontalAlignment.trailing : .leading
    let sentAt = ChatTime.clock(row.sentAt)
    let gone = row.message?.deleted == true || hidden != nil
    let cards = gone ? [] : ChatCards.links(in: row.text)
    let text = gone ? "" : ChatLink.without(chats.github.commentsShown(cards), in: row.text)
    let shows = gone ? nil : work
    let hasBubble = shows == nil && (gone || quoted != nil || !text.isEmpty)
    return HStack(alignment: .top, spacing: 12) {
      if mine {
        EmptyView()
      } else if row.continued {
        Color.clear.frame(width: face, height: 1)
      } else {
        Avatar(repository: "", login: row.from.login, size: 32)
      }
      VStack(alignment: side, spacing: 8) {
        VStack(alignment: side, spacing: 2) {
          if !row.continued {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
              if !mine {
                Text(row.from.login).slateText(.ui.weight(.semibold)).foregroundStyle(Slate.foreground).lineLimit(1)
              }
              Text(sentAt).slateCaption().fixedSize().accessibilityLabel(mine ? String(localized: "You, \(sentAt)") : sentAt)
              edited
            }
          }
          if let shows, let message = row.message {
            ChatWorkCard(message: message, words: shows.words, conversation: shows.conversation).padding(.leading, mine ? face + 12 : 0)
          }
          if hasBubble || !row.files.isEmpty {
            VStack(alignment: side, spacing: 6) {
              if hasBubble {
                bubble(text, cards, gone: gone)
              }
              if !gone {
                ChatMessageFiles(row: row, mine: mine, first: !hasBubble, look: look, hold: held)
              }
            }
          }
          if row.continued {
            edited
          }
        }
        if let message = row.message, !message.deleted {
          if hidden == nil {
            ChatCards(text: message.text, from: message.from.login, conversation: conversation)
          }
          if !message.reactions.isEmpty {
            reactions(message)
          }
        }
        if let replies = row.message?.replies, let openThread {
          thread(replies, open: openThread)
        }
        status
      }
      .frame(maxWidth: .infinity, alignment: Alignment(horizontal: side, vertical: .center))
      // As tall as its words: large text in a card would lose its last lines otherwise.
      .fixedSize(horizontal: false, vertical: true)
    }
    .padding(.top, row.continued ? 6 : 12)
    .background { Slate.warningSubtle.opacity(0.6).padding(.horizontal, -16).padding(.top, 4).padding(.bottom, -8).opacity(lit ? 1 : 0) }
    .contentShape(Rectangle())
    .onLongPressGesture(minimumDuration: 0.4, perform: held)
    .accessibilityElement(children: .contain)
    .accessibilityActions {
      if hidden == nil {
        Button("Reply, react and more", action: hold)
      }
    }
  }

  private func held() {
    guard row.message?.deleted == false, hidden == nil else { return }
    UIImpactFeedbackGenerator(style: .light).impactOccurred()
    hold()
  }

  @ViewBuilder private var edited: some View {
    if row.message?.editedAt != nil, row.message?.deleted == false, row.message?.work == nil {
      Text("Edited").slateCaption()
    }
  }

  /// The words with what they answer; none for a message that is only files, or a link whose card shows.
  private func bubble(_ text: String, _ cards: [ChatLink], gone: Bool) -> some View {
    let shape = UnevenRoundedRectangle(topLeadingRadius: mine ? 14 : 4, bottomLeadingRadius: 14, bottomTrailingRadius: mine ? 4 : 14, topTrailingRadius: 14)
    return WidthFraction(fraction: typeSize.isAccessibilitySize ? 1 : 0.78, edge: mine ? .trailing : .leading) {
      VStack(alignment: .leading, spacing: 4) {
        if let hidden {
          ChatKeptText(why: hidden) { shown = hidden }
        } else if gone {
          Text("Message deleted").slateText(.muted).foregroundStyle(Slate.mutedForeground)
        } else if let quoted {
          quote(quoted)
        }
        if !text.isEmpty {
          MarkdownView(text: ChatLink.linked(text, named: named) { chats.github.url($0, store: store) }, size: 14, style: .conversation, tags: chats.github.tags(cards, store: store), found: found).foregroundStyle(Slate.foreground)
        }
      }
      .environment(\.inBubble, true)
      .padding(.horizontal, 12).padding(.vertical, 8)
      .background(gone ? .clear : mine ? Slate.chatTint : Slate.muted, in: shape)
      .overlay { shape.strokeBorder(gone ? Slate.border : .clear, lineWidth: 1) }
    }
  }

  @ViewBuilder private func quote(_ quoted: ChatRow?) -> some View {
    let picture = quoted.flatMap { quotedKept == nil && !chats.coversPictures(of: $0.from.id) ? $0.files.first { $0.picture != nil } : nil }
    if let message = quoted?.message {
      Button { go(message) } label: { quote(message.from.login, quotedKept ?? quotedWork ?? message.words, picture) }.buttonStyle(.plain)
    } else {
      quote(quoted?.from.login, quoted?.words ?? String(localized: "An earlier message"), picture)
    }
  }

  private func quote(_ who: String?, _ words: String, _ picture: ChatFile?) -> some View {
    HStack(spacing: 8) {
      if let picture {
        ChatPicture(file: picture).frame(width: 40, height: 32).clipShape(RoundedRectangle(cornerRadius: 5))
      }
      VStack(alignment: .leading, spacing: 0) {
        if let who {
          Text(who).slateText(.caption).foregroundStyle(Slate.foreground)
        }
        Text(words).lineLimit(1)
      }
    }
    .slateText(.caption.weight(.regular)).foregroundStyle(Slate.foreground)
    .padding(EdgeInsets(top: picture == nil ? 6 : 4, leading: picture == nil ? 10 : 4, bottom: picture == nil ? 6 : 4, trailing: 10))
    .background(Slate.bubbleFill, in: RoundedRectangle(cornerRadius: Slate.controlRadius))
    .accessibilityElement(children: .combine)
  }

  private func reactions(_ message: ChatMessage) -> some View {
    FlowRow(spacing: 8, lineSpacing: 8) {
      ForEach(message.reactions, id: \.emoji) { reaction in
        let mine = reaction.people.contains { $0.id == you.id }
        Button { chats.act(.react(message.id, reaction.emoji, on: !mine)) } label: {
          HStack(spacing: 6) {
            Text(reaction.emoji).font(.system(size: 14))
            Text(verbatim: "\(reaction.people.count)").monospacedDigit()
          }
          .slateText(.caption).foregroundStyle(Slate.foreground)
          .padding(.horizontal, 10).frame(minHeight: 28)
          .background(mine ? Slate.secondary : .clear, in: Capsule())
          .overlay { Capsule().strokeBorder(mine ? Slate.foreground : Slate.border, lineWidth: 1) }
          .contentShape(Rectangle().inset(by: -8))
        }
        .buttonStyle(.plain).disabled(!canAct)
        .accessibilityLabel("\(reaction.emoji) \(reaction.people.map { $0.id == you.id ? String(localized: "you") : $0.login }.joined(separator: ", "))")
      }
      if canAct {
        Button(action: hold) {
          DesignIcon("smile-plus", size: 14).foregroundStyle(Slate.mutedForeground).padding(.horizontal, 10).frame(minHeight: 28)
            .overlay { Capsule().strokeBorder(Slate.border, lineWidth: 1) }
            .contentShape(Rectangle().inset(by: -8))
        }
        .buttonStyle(.plain).accessibilityLabel("Add a reaction")
      }
    }
  }

  private func thread(_ replies: ChatMessage.Replies, open: @escaping () -> Void) -> some View {
    Button(action: open) {
      HStack(spacing: 8) {
        HStack(spacing: -4) {
          ForEach(replies.people.prefix(3), id: \.id) { Avatar(repository: "", login: $0.login, size: 20) }
        }
        Text(replies.count == 1 ? String(localized: "1 reply") : String(localized: "\(replies.count) replies")).slateText(.caption.weight(.semibold)).foregroundStyle(Slate.chatAccent).fixedSize()
        Text("Last reply \(ChatTime.listed(Date(milliseconds: replies.lastAt)))").slateCaption().lineLimit(1)
        if newReply {
          Text("New").slateText(.caption).foregroundStyle(Slate.chatAccent)
        }
      }
      .frame(minHeight: 28).contentShape(Rectangle().inset(by: -8))
    }
    .buttonStyle(.plain)
    .accessibilityElement(children: .combine)
  }

  @ViewBuilder private var status: some View {
    if let outgoing = row.outgoing {
      ChatGoing(outgoing: outgoing, side: .trailing)
    } else if read {
      HStack(spacing: 4) {
        DesignIcon("check", size: 14)
        Text("Read")
      }
      .slateCaption()
    }
    if row.message?.deleted != true {
      ChatPostedLine(row: row, you: you.id)
    }
  }
}

/// How what you're sending goes: it's on its way, or why it didn't go and what to do about that.
struct ChatGoing: View {
  @Environment(Chats.self) private var chats
  let outgoing: ChatOutgoing
  let side: HorizontalAlignment

  var body: some View {
    if outgoing.unsent {
      let why = HStack(spacing: 4) {
        DesignIcon("circle-alert", size: 14)
        Text(outgoing.why.map { "\(String(localized: "Not sent.")) \($0.words)" } ?? String(localized: "Not sent"))
      }
      let next = HStack(spacing: 12) {
        Button("Try again") { chats.sendAgain(outgoing) }.underline()
        Button("Discard") { chats.discard(outgoing.id) }.underline()
      }
      .frame(minHeight: 28)
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 12) {
          why
          next
        }
        VStack(alignment: side, spacing: 0) {
          why
          next
        }
      }
      .buttonStyle(.plain).slateText(.caption).foregroundStyle(Slate.destructive)
    } else {
      HStack(spacing: 4) {
        DesignIcon("clock", size: 14)
        Text("Sending…")
      }
      .slateCaption()
    }
  }
}

/// In the place of words kept from you: why, and a tap to read them anyway.
struct ChatKeptText: View {
  let why: String
  let show: () -> Void

  var body: some View {
    Button(action: show) {
      Text("\(Text(why).foregroundStyle(Slate.mutedForeground))  \(Text("Show").fontWeight(.medium).foregroundStyle(Slate.foreground))")
        .slateText(.muted).multilineTextAlignment(.leading).contentShape(Rectangle().inset(by: -12))
    }
    .buttonStyle(.plain)
  }
}

/// Whether a message in a thread also went to the review thread on GitHub it's about.
private struct ChatPostedLine: View {
  @Environment(Chats.self) private var chats
  @Environment(\.openURL) private var openURL
  let row: ChatRow
  let you: Int64

  var body: some View {
    let reply = row.from.id == you ? chats.replies[row.id] : nil
    let posted: String? = if case let .posted(url)? = reply {
      row.message?.posted ?? url
    } else {
      row.message?.posted
    }
    if let posted, let url = URL(string: posted), let link = ChatLink.links(in: posted).first, case let .comment(item, _) = link.kind {
      Button { openURL(url) } label: {
        line("git-pull-request", row.from.id == you ? String(localized: "You also posted this to the review thread on #\(String(item.number))")
          : String(localized: "\(row.from.login) also posted this to the review thread on #\(String(item.number))"))
      }
      .buttonStyle(.plain)
    } else if case .posting? = reply {
      line("clock", String(localized: "Posting on GitHub…"))
    } else if case let .failed(reason)? = reply {
      line("circle-alert", String(localized: "Not posted on GitHub: \(reason)"), color: Slate.destructive)
    } else if case let .interrupted(review)? = reply {
      VStack(alignment: .trailing, spacing: 4) {
        line("circle-alert", String(localized: "GitHub reply interrupted for \(review.login). Check the thread before replying again."), color: Slate.destructive)
        HStack(spacing: 16) {
          if let pull = review.item.pullURL, let url = URL(string: "#discussion_r\(review.comment)", relativeTo: pull) {
            Button("Review \(review.item.repository)#\(String(review.item.number))") { openURL(url.absoluteURL) }
          }
          Button("Dismiss") { chats.dismissInterruptedReply(row.id) }
        }
        .buttonStyle(.plain).slateText(.caption).foregroundStyle(Slate.chatAccent)
      }
    }
  }

  private func line(_ icon: String, _ text: String, color: Color = Slate.mutedForeground) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 4) {
      DesignIcon(icon, size: 14).alignmentGuide(.firstTextBaseline) { $0[.bottom] - 2 }
      Text(text).multilineTextAlignment(.leading)
    }
    .slateText(.caption.weight(.regular)).foregroundStyle(color)
  }
}

/// A day, or where the new messages start: the words, then a line.
struct ChatDivider: View {
  let text: String
  var new = false

  var body: some View {
    HStack(spacing: 12) {
      Text(text).slateText(.caption.weight(.semibold)).foregroundStyle(new ? Slate.chatAccent : Slate.mutedForeground).fixedSize()
      Rectangle().fill(new ? Slate.chatAccent.opacity(0.4) : Slate.border).frame(height: 1)
    }
    .padding(.top, 16)
    .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
  }
}

/// What a hold on a message offers: GitHub's reactions, then answering it, and what its writer or an admin can do.
struct ChatMessageSheet: View {
  @Environment(Chats.self) private var chats
  @Environment(Overlays.self) private var overlays
  let message: ChatMessage
  let you: Int64
  let canAct: Bool
  /// Not while a request waits for its answer: what it asks with stays as it was sent.
  let canEdit: Bool
  /// Whether this person may delete what others wrote.
  let admin: Bool
  /// What deleting it does to the others.
  let deleting: String
  /// Whether it's pinned, and pins or unpins it for everyone; nil where it can't be.
  var pin: (on: Bool, turn: () -> Void)?
  let reply: () -> Void
  var openThread: (() -> Void)?
  let edit: () -> Void

  var body: some View {
    let mine = message.reactions.first { $0.people.contains { $0.id == you } }?.emoji
    if canAct {
      HStack(spacing: 0) {
        ForEach(GitHubClient.reactionNames.compactMap { ReactionRow.emoji[$0] }, id: \.self) { emoji in
          Button {
            overlays.dismiss()
            chats.act(.react(message.id, emoji, on: emoji != mine))
          } label: {
            Text(emoji).font(.system(size: 24)).frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
              .background(emoji == mine ? Slate.secondary : .clear, in: RoundedRectangle(cornerRadius: Slate.controlRadius))
          }
          .buttonStyle(.plain).accessibilityAddTraits(emoji == mine ? .isSelected : [])
        }
      }
      SlateDivider()
    }
    VStack(alignment: .leading, spacing: 0) {
      if canAct {
        action("corner-up-left", String(localized: "Reply"), reply)
        if let openThread {
          action("messages-square", String(localized: "Reply in thread"), openThread)
        }
        if let pin {
          action(pin.on ? "pin-off" : "pin", pin.on ? String(localized: "Unpin message") : String(localized: "Pin message"), pin.turn)
        }
      }
      if !message.text.isEmpty {
        action("copy", String(localized: "Copy text")) {
          UIPasteboard.general.string = message.text
          overlays.show(toast: String(localized: "Copied"))
        }
      }
      files
      if chats.state.canReport(message.from.id, message: message.id), message.from.id != you, message.work == nil {
        action("flag", String(localized: "Report message")) { overlays.sheet { ChatReportSheet(person: message.from, message: message) } }
      }
      if message.from.id == you, canEdit, message.work == nil {
        action("pencil", String(localized: "Edit"), edit)
      }
      if message.from.id == you || admin {
        action("trash-2", String(localized: "Delete"), color: Slate.destructive) {
          overlays.alert(message.from.id == you ? String(localized: "Delete this message?") : String(localized: "Delete this message from \(message.from.login)?"), message: deleting,
                         actions: [.init(title: String(localized: "Delete"), destructive: true) { chats.act(.delete(message.id)) }])
        }
      }
    }
  }

  /// Its pictures, once you may see them; each other file has a button of its own.
  @ViewBuilder private var files: some View {
    let pictures = chats.coversPictures(of: message.from.id) ? [] : (message.files ?? []).filter { $0.picture != nil }
    if pictures.count == 1, let picture = pictures.first {
      action("images", String(localized: "Copy picture")) { chats.copy(picture, overlays) }
    }
    if !pictures.isEmpty {
      action("download", pictures.count == 1 ? String(localized: "Save to Photos") : String(localized: "Save all to Photos")) { chats.saveToPhotos(pictures, overlays) }
    }
  }

  private func action(_ icon: String, _ title: String, color: Color = Slate.foreground, _ perform: @escaping () -> Void) -> some View {
    Button {
      overlays.dismiss()
      perform()
    } label: {
      SheetRow {
        DesignIcon(icon, size: 16).foregroundStyle(color)
        Text(title).foregroundStyle(color)
      }
    }
    .buttonStyle(.plain)
  }
}

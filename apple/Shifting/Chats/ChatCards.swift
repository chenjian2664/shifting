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
import Observation
import ShiftingSync
import SwiftUI

/// What chats show of GitHub, read with this iPhone's own sign-in and kept while the app runs.
@MainActor
@Observable
final class ChatGitHub {
  private(set) var session = UUID()
  private var items: [String: HostingItem] = [:]
  private(set) var people: [String: HostingProfile] = [:]
  /// What this iPhone's sign-in can't open.
  private var closed: Set<String> = []
  /// Which checks failed as this iPhone last saw a pull request's fail, and when all passed after it: GitHub itself only says how they stand now.
  private var failures: [String: (at: Date, checks: [String], passedAt: Date?)] = [:]
  @ObservationIgnored private var readAt: [String: Date] = [:]

  /// A card on screen is asked for again after this long; a comment's sooner, as a merge can wait for someone to resolve it.
  private static func fresh(threads: Bool) -> TimeInterval {
    threads ? 2 * 60 : 5 * 60
  }

  /// GitHub.com's sign-in on this iPhone, if there is one.
  static func client(_ sync: CompanionSyncService) -> GitHubClient? {
    sync.hosting.github.flatMap { sync.hosting.client(for: $0) } as? GitHubClient
  }

  /// A real list may have been read under a different sign-in. Only sample cards can borrow it.
  func item(_ item: ChatItem, store: AppStore) -> HostingItem? {
    guard !isClosed(item) else { return nil }
    if let facts = items[item.key] {
      return facts
    }
    guard store.isPreview else { return nil }
    return store.pullRequests.first {
      $0.number == item.number && $0.repository.caseInsensitiveCompare(item.repository) == .orderedSame && store.isOnGitHubCom($0.repository)
    }.map { pull in
      HostingItem(title: pull.title, author: pull.author, state: HostingState(rawValue: pull.state.rawValue.lowercased()) ?? .open, updatedAt: pull.updatedAt, draft: pull.draft,
                  checks: pull.checks, reviewDecision: pull.reviewDecision)
    }
  }

  func isClosed(_ item: ChatItem) -> Bool {
    closed.contains(item.key)
  }

  /// What happened to a pull request, its checks included.
  func verdicts(_ item: ChatItem, store: AppStore) -> [HostingVerdict] {
    let failure = failures[item.key]
    return (self.item(item, store: store)?.verdicts ?? []) + (failure.map { [HostingVerdict(kind: .failed, actor: "", at: $0.at, checks: $0.checks)] } ?? [])
      + (failure?.passedAt.map { [HostingVerdict(kind: .passed, actor: "", at: $0)] } ?? [])
  }

  func seeChecks(_ key: String, _ item: HostingItem) {
    guard let at = item.checkedAt else { return }
    let known = failures[key]
    if !item.failing.isEmpty {
      let goesOn = known.map { $0.passedAt == nil } == true
      failures[key] = (goesOn ? known?.at ?? at : at, item.failing, nil)
    } else if let known, known.passedAt == nil, at > known.at, item.checks?.pending == 0 {
      failures[key] = (known.at, known.checks, at)
    }
  }

  /// Its page, a pull request's once it's known to be one.
  func url(_ item: ChatItem, store: AppStore) -> URL? {
    self.item(item, store: store).map { $0.isIssue ? item.url : item.pullURL } ?? item.url
  }

  /// Reads it, with its review threads when a comment on it is shown. What can't be read stays a link.
  func read(_ item: ChatItem, threads: Bool, with client: GitHubClient?) async {
    let key = item.key + (threads ? " threads" : "")
    guard let client, readAt[key].map({ Date.now.timeIntervalSince($0) > Self.fresh(threads: threads) }) ?? true else { return }
    let signIn = session
    let started = Date.now
    func current() -> Bool {
      session == signIn && readAt[key] == started
    }
    readAt[key] = started
    do {
      var read = try await client.item(repository: item.repository, number: item.number, threads: threads)
      guard current() else { return }
      if !threads {
        read.threads = items[item.key]?.threads ?? []
      }
      items[item.key] = read
      closed.remove(item.key)
      seeChecks(item.key, read)
    } catch HostingClientError.notFound, HostingClientError.unauthorized, HostingClientError.invalidResponse {
      guard current() else { return }
      // A GraphQL permission error can arrive as an invalid response with HTTP 200.
      // A concurrent read of the same card with or without its comments can't restore it.
      readAt[item.key + (threads ? "" : " threads")] = nil
      items[item.key] = nil
      failures[item.key] = nil
      closed.insert(item.key)
    } catch {
      if current() {
        readAt[key] = nil
      }
    }
  }

  /// Reads someone's profile, once.
  func read(person login: String, with client: GitHubClient?) async -> HostingProfile? {
    let key = login.lowercased()
    if people[key] == nil, let client {
      let signIn = session
      let profile = try? await client.profile(login: login)
      guard session == signIn else { return nil }
      people[key] = profile
    }
    return people[key]
  }

  /// The review comment a link names, in its thread.
  func comment(_ item: ChatItem, id: Int64) -> (thread: HostingThread, comment: HostingComment)? {
    for thread in items[item.key]?.threads ?? [] {
      if let comment = thread.comments.first(where: { $0.url?.hasSuffix("#discussion_r\(id)") == true }) {
        return (thread, comment)
      }
    }
    return nil
  }

  /// Whether a card shows a comment on it.
  func showsComments(on item: ChatItem) -> Bool {
    items[item.key]?.threads.isEmpty == false
  }

  /// Resolves a review thread for everyone with this iPhone's own GitHub sign-in, or takes that back. Its cards say so once GitHub took it; else this
  /// says why it didn't.
  func resolve(_ thread: String, _ resolved: Bool, on item: ChatItem, with client: GitHubClient) async -> String? {
    let signIn = session
    func again() async {
      guard session == signIn else { return }
      readAt[item.key + " threads"] = nil
      await read(item, threads: true, with: client)
    }
    do {
      _ = try await client.write(.resolve(thread: thread, resolved: resolved), repository: item.repository, number: item.number, head: "")
    } catch let HostingWriteError.refused(reason) {
      return reason
    } catch {
      // It may have arrived all the same.
      await again()
      return items[item.key]?.threads.first { $0.id == thread }?.resolved == resolved ? nil : String(localized: "GitHub didn’t answer.")
    }
    guard session == signIn else { return nil }
    if let at = items[item.key]?.threads.firstIndex(where: { $0.id == thread }) {
      items[item.key]?.threads[at].resolved = resolved
    }
    Task { await again() }
    return nil
  }

  /// The review comments whose words show in a card, so their links needn't.
  func commentsShown(_ cards: [ChatLink]) -> Set<String> {
    Set(cards.filter {
      if case let .comment(item, id) = $0.kind {
        return comment(item, id: id) != nil
      }
      return false
    }.map(\.id))
  }

  /// A tag for each pull request and issue with a card, which names its repository.
  func tags(_ cards: [ChatLink], store: AppStore) -> [String: LinkTag] {
    cards.reduce(into: [:]) { tags, link in
      if case let .item(item) = link.kind, let mark = self.item(item, store: store)?.mark {
        tags[item.key] = LinkTag(icon: mark.icon, color: mark.color, text: "#\(item.number)")
      }
    }
  }

  /// Forget previews and the reads still in flight under the previous sign-in.
  func reset() {
    session = UUID()
    items = [:]
    people = [:]
    readAt = [:]
    closed = []
    failures = [:]
  }

  func show(sample: [String: HostingItem], people: [String: HostingProfile]) {
    reset()
    items = sample
    self.people = people
    for (key, item) in sample {
      seeChecks(key, item)
    }
  }
}

/// A card for each pull request, issue and review comment a message links, as GitHub has it now, and for a group's link. What this
/// iPhone can't see stays a link.
struct ChatCards: View {
  @Environment(Shell.self) private var shell
  let text: String
  /// Who sent it, so a comment someone else wrote says so.
  let from: String
  /// Where it's said, for what can be started from there.
  var conversation: UUID?

  /// What gets a card. A message that links more keeps the rest as links, so a pasted list never fills the chat.
  static func links(in text: String) -> [ChatLink] {
    Array(ChatLink.links(in: text).filter {
      if case .page = $0.kind {
        false
      } else {
        true
      }
    }.prefix(3))
  }

  var body: some View {
    ForEach(Self.links(in: text)) { ChatCard(link: $0, from: from, conversation: conversation) }
    if let code = ChatText.joinCode(text) {
      Button { shell.push(ChatsRoute.join(code: code)) } label: {
        ChatEmbed(icon: "users", color: Slate.mutedForeground) {
          Text("Invite to a group").slateText(.ui).foregroundStyle(Slate.foreground)
          Text("See who is in it before you join")
        }
      }
      .buttonStyle(.plain)
    }
  }
}

/// The quiet box a card is: an icon, then a title and small muted facts.
private struct ChatEmbed<Words: View>: View {
  let icon: String
  let color: Color
  @ViewBuilder var words: Words

  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      DesignIcon(icon, size: 16).foregroundStyle(color).padding(.top, 2)
      VStack(alignment: .leading, spacing: 2) { words }.multilineTextAlignment(.leading)
    }
    .slateCaption().chatEmbed()
  }
}

private extension View {
  func chatEmbed() -> some View {
    let shape = RoundedRectangle(cornerRadius: Slate.insetRadius)
    return padding(.horizontal, 14).padding(.vertical, 12).frame(maxWidth: .infinity, alignment: .leading)
      .background(Slate.card, in: shape).overlay { shape.strokeBorder(Slate.border, lineWidth: 1) }.contentShape(Rectangle())
  }
}

private struct ChatCard: View {
  @Environment(Chats.self) private var chats
  @Environment(AppStore.self) private var store
  @Environment(CompanionSyncService.self) private var sync
  @Environment(Overlays.self) private var overlays
  @Environment(\.openURL) private var openURL
  let link: ChatLink
  let from: String
  let conversation: UUID?
  @State private var resolving = false
  /// Why the comment stands as it did after a tap on Resolve or Unresolve.
  @State private var unchanged: String?

  var body: some View {
    VStack(spacing: 0) {
      // Always there, so it's known when the message comes on screen; it takes no room until it holds a card.
      Color.clear.frame(height: 0)
      switch link.kind {
      case let .item(item): card(item)
      case let .comment(item, id):
        if let found = chats.github.comment(item, id: id) {
          comment(found.thread, found.comment, id, on: item)
        } else {
          card(item)
        }
      case .page: EmptyView()
      }
    }
    .task(id: link.id + chats.github.session.uuidString) {
      guard !store.isPreview else { return }
      switch link.kind {
      case let .item(item): await chats.github.read(item, threads: false, with: ChatGitHub.client(sync))
      case let .comment(item, _): await chats.github.read(item, threads: true, with: ChatGitHub.client(sync))
      case .page: break
      }
    }
  }

  @ViewBuilder private func card(_ item: ChatItem) -> some View {
    if let facts = chats.github.item(item, store: store) {
      Button { (facts.isIssue ? item.url : item.pullURL).map { openURL($0) } } label: {
        ChatEmbed(icon: facts.mark.icon, color: facts.mark.color) {
          Text(MarkdownView.slate(MarkdownView.title(facts.title), .ui)).slateText(.ui).foregroundStyle(Slate.foreground).lineLimit(3)
          FlowRow(spacing: 8, lineSpacing: 2) {
            Text(verbatim: "\(item.repository) #\(item.number)")
            Text(facts.mark.state)
            if let additions = facts.additions, let deletions = facts.deletions {
              HStack(spacing: 6) {
                Text(verbatim: "+\(additions)").foregroundStyle(Slate.successText)
                Text(verbatim: "−\(deletions)").foregroundStyle(Slate.destructive)
              }
              .slateText(.caption)
              .accessibilityElement(children: .ignore)
              .accessibilityLabel(String(localized: "\(additions) lines added, \(deletions) removed"))
            }
            if let checks = facts.checks, checks.total > 0 {
              if checks.failed > 0 {
                RowFact(icon: "circle-x", text: String(localized: "\(checks.failed) failing"), tint: Slate.destructive)
              } else if checks.pending > 0 {
                RowFact(icon: "circle-dot", text: String(localized: "Checks running"), tint: Slate.warningText)
              } else {
                RowFact(icon: "circle-check", text: String(localized: "Checks passed"), tint: Slate.successText)
              }
            }
          }
        }
      }
      .buttonStyle(.plain)
      .accessibilityElement(children: .combine)
    }
  }

  /// A review comment: what it's on, where, and its words.
  private func comment(_ thread: HostingThread, _ comment: HostingComment, _ id: Int64, on item: ChatItem) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      Button { openURL(link.url) } label: {
        VStack(alignment: .leading, spacing: 8) {
          about(thread, by: comment.actor, on: item)
          HStack(spacing: 4) {
            DesignIcon("file-code", size: 14)
            Text(verbatim: thread.path).foregroundStyle(Slate.foreground).lineLimit(1).truncationMode(.head)
            if let line = thread.line ?? thread.originalLine {
              Text(verbatim: ":\(line)").fixedSize()
            }
          }
          .slateText(.diff)
        }
        .slateText(.muted).foregroundStyle(Slate.mutedForeground).multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      MarkdownView(text: comment.body, size: 14, repository: item.repository, style: .conversation, tags: [:]).foregroundStyle(Slate.foreground)
      let fix = conversation.map { ChatFixButton(item: item, id: id, author: comment.actor, resolved: thread.resolved, conversation: $0) }
      let pull = Button("Open pull request") { openURL(link.url) }
      ViewThatFits(in: .horizontal) {
        row(thread, on: item) {
          fix
          pull
          Button("Open on GitHub") { UIApplication.shared.open(link.url) }
        }
        // Its page leads there, too.
        row(thread, on: item) {
          fix
          pull
        }
        // And a tap on the card leads to its page.
        if chats.github.item(item, store: store)?.author.caseInsensitiveCompare(chats.me?.login ?? "") == .orderedSame {
          row(thread, on: item) { fix }
        }
        // For the largest text.
        VStack(alignment: .leading, spacing: 0) {
          fix
          pull
          resolve(thread, on: item, inWords: true)
        }
      }
      .lineLimit(1).fixedSize(horizontal: false, vertical: true)
      .buttonStyle(ChatCardLink())
      if let unchanged {
        HStack(spacing: 6) {
          DesignIcon("circle-alert", size: 14)
          Text(unchanged).fixedSize(horizontal: false, vertical: true)
        }
        .slateText(.caption).foregroundStyle(Slate.destructive)
      }
    }
    .onChange(of: thread.resolved) { unchanged = nil }
    .chatEmbed()
    .onTapGesture { openURL(link.url) }
  }
}

private extension ChatCard {
  /// What a comment is on and how it stands, on one line, with fewer words where that takes it. Where it takes two, no line starts with a dot.
  func about(_ thread: HostingThread, by actor: String, on item: ChatItem) -> some View {
    let (words, fewer) = actor == from ? (String(localized: "Review comment on"), String(localized: "Comment on"))
      : (String(localized: "Review comment by \(actor) on"), String(localized: "Comment by \(actor) on"))
    return ViewThatFits(in: .horizontal) {
      ForEach([words, fewer], id: \.self) { words in
        HStack(spacing: 6) {
          place(words, item)
          stands(thread, dot: true)
        }
      }
      FlowRow(spacing: 6, lineSpacing: 4) {
        place(words, item)
        stands(thread, dot: false)
      }
    }
  }

  @ViewBuilder func place(_ words: String, _ item: ChatItem) -> some View {
    HStack(spacing: 6) {
      DesignIcon("message-square", size: 14)
      Text(words)
    }
    HStack(spacing: 4) {
      let mark = chats.github.item(item, store: store)?.mark
      DesignIcon(mark?.icon ?? "git-pull-request", size: 14).foregroundStyle(mark?.color ?? Slate.mutedForeground)
      Text(verbatim: "#\(item.number)").foregroundStyle(Slate.foreground)
    }
  }

  @ViewBuilder func stands(_ thread: HostingThread, dot: Bool) -> some View {
    if thread.resolved {
      HStack(spacing: 4) {
        DesignIcon("circle-check", size: 14).foregroundStyle(Slate.mergedText)
        Text("Resolved")
      }
    } else {
      Text(dot ? "· Unresolved" : "Unresolved")
    }
  }

  /// What can be done with it, side by side, and Resolve at the end.
  func row(_ thread: HostingThread, on item: ChatItem, @ViewBuilder _ others: () -> some View) -> some View {
    HStack(spacing: 0) {
      HStack(spacing: 16, content: others)
      Spacer(minLength: 16)
      resolve(thread, on: item)
    }
  }

  /// Resolves the comment for everyone, for whoever GitHub lets. Taking it back is rare, so beside the others that's only a sign.
  @ViewBuilder func resolve(_ thread: HostingThread, on item: ChatItem, inWords: Bool = false) -> some View {
    if let id = thread.id, thread.canResolve, conversation != nil, chats.github.item(item, store: store)?.state == .open {
      Button { change(id, resolved: !thread.resolved, on: item) } label: {
        HStack(spacing: 6) {
          if thread.resolved, !inWords {
            DesignIcon("rotate-ccw", size: 18).foregroundStyle(Slate.mutedForeground).frame(minWidth: 32, alignment: .trailing)
          } else {
            DesignIcon(thread.resolved ? "rotate-ccw" : "circle-check", size: 14)
            Text(thread.resolved ? "Unresolve" : "Resolve")
          }
        }
        .opacity(resolving ? 0 : 1).overlay {
          if resolving {
            Spinner(color: Slate.mutedForeground)
          }
        }
      }
      .disabled(resolving)
      .accessibilityLabel(thread.resolved ? String(localized: "Unresolve") : String(localized: "Resolve"))
      .accessibilityValue(resolving ? String(localized: "Asking GitHub") : "")
    }
  }

  func change(_ id: String, resolved: Bool, on item: ChatItem) {
    guard !store.isPreview else {
      overlays.show(toast: String(localized: "Sample data · nothing was sent"))
      return
    }
    guard let client = ChatGitHub.client(sync) else {
      unchanged = String(localized: "Sign in to GitHub on this iPhone first.")
      return
    }
    resolving = true
    unchanged = nil
    Task { [signIn = chats.github.session] in
      defer { resolving = false }
      guard chats.github.session == signIn else { return }
      let why = await chats.github.resolve(id, resolved, on: item, with: client)
      guard chats.github.session == signIn else { return }
      unchanged = why.map { resolved ? String(localized: "Not resolved. \($0)") : String(localized: "Still resolved. \($0)") }
    }
  }
}

extension HostingItem {
  /// Its state as GitHub shows it: the icon, its color and the word.
  var mark: (icon: String, color: Color, state: String) {
    switch (isIssue, state) {
    case (true, .open): ("circle-dot", Slate.successText, String(localized: "Open"))
    case (true, _): ("circle-check", Slate.mergedText, String(localized: "Closed"))
    case (false, .merged): ("git-merge", Slate.mergedText, String(localized: "Merged"))
    case (false, .closed): ("git-pull-request-closed", Slate.destructive, String(localized: "Closed"))
    case (false, .open): draft ? ("git-pull-request-draft", Slate.mutedForeground, String(localized: "Draft")) : ("git-pull-request", Slate.successText, String(localized: "Open"))
    }
  }
}

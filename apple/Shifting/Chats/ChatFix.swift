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

extension AppStore {
  /// The task that works on this pull request of GitHub.com, on whichever Mac.
  func task(on item: ChatItem) -> TaskSummary? {
    tasks.first { task in
      task.kind != .review && task.pullRequestNumber == item.number && repositories.contains {
        $0.macID == task.macID && $0.id == task.workspaceID && $0.isOnGitHubCom && $0.name.caseInsensitiveCompare(item.repository) == .orderedSame
      }
    }
  }
}

extension CompanionSyncService {
  /// What new work on a Mac can run on, the one it starts with first; none for a Mac that can't be asked to fix a comment yet.
  func agents(of macID: UUID, _ store: AppStore) -> [ReadCatalog.Agent] {
    if store.isPreview {
      [.init(id: "codex", label: "Codex"), .init(id: "claude", label: "Claude Code")]
    } else if case let .catalog(catalog) = reads.state(.catalog, macID: macID).data {
      catalog.agents ?? []
    } else {
      []
    }
  }

  /// This iPhone's last request to fix a comment, and the task its Mac gave it to.
  func fix(of comment: Int64) -> OutboxEntry? {
    outbox.visibleEntries.last { entry in
      if case let .fixComments(_, _, comments, _, _) = entry.request.operation {
        comments.contains(comment) && !entry.state().neverRan
      } else {
        false
      }
    }
  }
}

/// Has an agent on one of your Macs fix what a reviewer said, right from the chat, for whoever opened the pull request; then it leads to the task.
struct ChatFixButton: View {
  @Environment(Chats.self) private var chats
  @Environment(AppStore.self) private var store
  @Environment(CompanionSyncService.self) private var sync
  @Environment(Overlays.self) private var overlays
  @Environment(Shell.self) private var shell
  let item: ChatItem
  let id: Int64
  let author: String
  let resolved: Bool
  let conversation: UUID

  var body: some View {
    let sent = sync.fix(of: id)
    if sent == nil, isShown {
      if let task = store.task(on: item) {
        button(String(localized: "Open task")) { shell.open(task: task) }
      }
    } else if let sent, let task = sent.receipt?.result?.id {
      button(String(localized: "Open task")) { shell.show(TaskRoute(macID: sent.request.destinationMacID, taskID: task)) }
    } else if sent != nil {
      HStack(spacing: 6) {
        Spinner(size: 14, color: Slate.mutedForeground)
        Text("Asking your Mac…")
      }
      .foregroundStyle(Slate.mutedForeground).frame(minHeight: 32)
    } else if !resolved, let facts = chats.github.item(item, store: store), facts.state == .open, facts.author.caseInsensitiveCompare(chats.me?.login ?? "") == .orderedSame, !places.isEmpty {
      button(String(localized: "Fix")) {
        let destination = chats.sharing(in: conversation)
        overlays.sheet { ChatFixSheet(item: item, id: id, author: author, branch: facts.branch, destination: destination, places: places) }
      }
    }
  }

  /// Your agent works on it already, as a card here says.
  private var isShown: Bool {
    let held = chats.state.conversations[conversation]
    return held?.messages.contains { $0.from.id == held?.me?.id && !$0.deleted && $0.work?.kind == .fix && $0.work?.comments.contains(id) == true } == true
  }

  /// The Macs that watch its repository and have an agent for it.
  private var places: [WatchedRepository] {
    let watched = store.repositories.filter { $0.isOnGitHubCom && $0.name.caseInsensitiveCompare(item.repository) == .orderedSame && !sync.agents(of: $0.macID, store).isEmpty }
    // The one that works on it already, then the one picked last.
    let first = store.task(on: item)?.macID ?? store.selectedMacID
    return watched.filter { $0.macID == first } + watched.filter { $0.macID != first }
  }

  private func button(_ title: String, _ action: @escaping () -> Void) -> some View {
    Button(action: action) {
      HStack(spacing: 6) {
        DesignIcon("code-xml", size: 14)
        Text(title)
      }
    }
    .buttonStyle(ChatCardLink())
  }
}

/// A quiet action at a card's foot, as tall as a finger.
struct ChatCardLink: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label.slateText(.ui).foregroundStyle(Slate.foreground).frame(minHeight: 32).contentShape(Rectangle().inset(by: -6)).opacity(configuration.isPressed ? 0.6 : 1)
  }
}

/// The destination shown for a review or a fix. A topic's ID is the same for everyone in it.
struct ChatSharing: Equatable {
  let owner: CompanionServer.ChatEnrollment
  let conversation: UUID
  private static let key = "chatShares"

  private var preference: String {
    "\(owner.server) \(owner.account) \(owner.github) \(owner.device) \(owner.joinedAt) \(conversation)"
  }

  func isOn(_ defaults: UserDefaults) -> Bool {
    (defaults.stringArray(forKey: Self.key) ?? []).contains(preference)
  }

  func keep(_ on: Bool, _ defaults: UserDefaults) {
    let others = (defaults.stringArray(forKey: Self.key) ?? []).filter { $0 != preference }
    defaults.set(Array((others + (on ? [preference] : [])).suffix(100)), forKey: Self.key)
  }
}

/// The switch in what starts a task or a review: who sees how far it is, and what they never see.
struct ChatShareToggle: View {
  let name: String
  var review = false
  @Binding var on: Bool

  var body: some View {
    Toggle(isOn: $on) {
      VStack(alignment: .leading, spacing: 2) {
        Text(review ? "Show \(name) how far the review is" : "Share progress with \(name)").slateText(.ui).foregroundStyle(Slate.foreground)
        Text(review ? "The steps, in your chat. Never what it found, until you post it." : "The steps, in this chat. Never words, commands, or code that isn’t pushed.").slateCaption()
      }
    }
    .toggleStyle(SlateToggleStyle())
    .padding(.horizontal, 12).padding(.vertical, 10).background(Slate.muted, in: RoundedRectangle(cornerRadius: Slate.insetRadius))
  }
}

/// Which agent fixes a review comment, on which Mac, and whether the chat sees how far it is.
struct ChatFixSheet: View {
  @Environment(Chats.self) private var chats
  @Environment(AppStore.self) private var store
  @Environment(CompanionSyncService.self) private var sync
  @Environment(Overlays.self) private var overlays
  let item: ChatItem
  let id: Int64
  let author: String
  var branch: String?
  let destination: ChatSharing?
  let places: [WatchedRepository]
  @State private var mac: UUID?
  @State private var agent: String?
  @State private var shares: Bool?

  var body: some View {
    let place = places.first { $0.macID == self.mac } ?? places[0]
    let agents = sync.agents(of: place.macID, store)
    let task = store.task(on: item).flatMap { $0.macID == place.macID ? $0 : nil }
    let chosen = agents.first { $0.id == agent } ?? agents.first
    let feed = Feed(store: store, sync: sync)
    let mac = feed.mac(place.macID)
    // A task host runs no chat, so nothing there could show it.
    let chat = mac.isHost ? nil : chats.audience(destination, from: place.macID)
    VStack(alignment: .leading, spacing: 12) {
      SheetTitle(text: String(localized: "Fix this comment"))
      Text(branch.map { String(localized: "It starts with \(author)’s comment and works on \($0), the branch of #\(String(item.number)).") } ?? String(localized: "It starts with \(author)’s comment and works on the branch of #\(String(item.number))."))
        .slateText(.muted).foregroundStyle(Slate.mutedForeground).fixedSize(horizontal: false, vertical: true)
      VStack(spacing: 0) {
        if let task {
          // The pull request's task has its agent already.
          fact(String(localized: "Agent"), task.agent, agent: task.agent)
        } else {
          pick(String(localized: "Agent"), agents.map { ($0.id, $0.label) }, chosen: chosen?.id) { agent = $0 }
        }
        SlateDivider()
        pick(String(localized: "Runs on"), places.map { ($0.macID, feed.mac($0.macID).name) }, chosen: place.macID) {
          self.mac = $0
          agent = nil
        }
      }
      .background(Slate.muted, in: RoundedRectangle(cornerRadius: Slate.insetRadius))
      if let chat {
        ChatShareToggle(name: chats.state.place(of: chat), on: Binding { shares ?? chats.sharesProgress(destination) } set: { shares = $0 })
      }
      Button(task == nil ? "Start task" : "Send to the agent") { start(place, task == nil ? chosen?.id : nil, chat == nil ? nil : destination, mac.name) }
        .buttonStyle(SlateButtonStyle(wide: true)).disabled(task == nil && chosen == nil)
    }
    .onChange(of: chat?.id) { shares = nil }
  }

  private func fact(_ title: String, _ value: String, agent: String? = nil, picks: Bool = false) -> some View {
    HStack(spacing: 8) {
      Text(title).slateText(.ui).foregroundStyle(Slate.foreground)
      Spacer(minLength: 8)
      if let agent {
        AgentMark(agent: agent, size: 16)
      }
      Text(value).slateText(.muted).foregroundStyle(Slate.foreground).lineLimit(1)
      if picks {
        DesignIcon("chevron-down", size: 16).foregroundStyle(Slate.mutedForeground)
      }
    }
    .padding(.horizontal, 12).frame(maxWidth: .infinity, minHeight: 48).contentShape(Rectangle())
    .accessibilityElement(children: .combine)
  }

  @ViewBuilder private func pick<ID: Hashable>(_ title: String, _ choices: [(id: ID, name: String)], chosen: ID?, _ choose: @escaping (ID) -> Void) -> some View {
    let name = choices.first { $0.id == chosen }?.name ?? ""
    let agent = chosen as? String
    if choices.count > 1 {
      Menu {
        Picker(title, selection: Binding { chosen } set: { $0.map(choose) }) {
          ForEach(choices, id: \.id) { Text($0.name).tag(Optional($0.id)) }
        }
      } label: { fact(title, name, agent: agent, picks: true) }
    } else {
      fact(title, name, agent: agent)
    }
  }

  private func start(_ place: WatchedRepository, _ agent: String?, _ destination: ChatSharing?, _ mac: String) {
    let on = shares ?? chats.sharesProgress(destination)
    overlays.dismiss()
    Task {
      let share = chats.progress(destination, on: on, from: place.macID, item: item, for: author, comments: [id])
      let operation = RemoteOperation.fixComments(workspaceID: place.id, number: Int64(item.number), comments: [id], agent: agent, share: share)
      if await CardSender(store: store, sync: sync, overlays: overlays).send(operation, to: place.macID) {
        overlays.show(toast: String(localized: "Sent to \(mac)"))
      }
    }
  }
}

extension ChatState {
  /// Someone else in a chat, by their name on GitHub.
  func person(named login: String, in conversation: UUID) -> GitHubUser? {
    guard let held = conversations[conversation] else { return nil }
    let people = held.topic.flatMap { groups[$0.group]?.people.map(\.github) } ?? held.standing.members.map(\.github)
    return people.first { $0.id != held.me?.id && $0.login.caseInsensitiveCompare(login) == .orderedSame }
  }

  /// The chat a pull request was last mentioned in, whose people may see how far work on it is.
  func chat(about item: ChatItem) -> ChatConversation? {
    guard people?.work == true else { return nil }
    return conversations.values.filter { $0.standing.status == .open && !$0.isMemo }.compactMap { held -> (held: ChatConversation, at: Int64)? in
      let last = held.messages.last { message in
        ChatLink.links(in: message.text).contains { link in
          switch link.kind {
          case let .item(found), let .comment(found, _): found.key == item.key
          case .page: false
          }
        }
      }
      return last.map { (held, $0.sentAt) } ?? (held.topic.flatMap { ChatLink.topic($0.name) }?.item.key == item.key ? (held, held.messages.first?.sentAt ?? 0) : nil)
    }
    .max { $0.at < $1.at }?.held
  }
}

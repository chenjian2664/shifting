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

/// Your memo: what you keep for yourself, and nobody else can open.
struct MemoChat: View {
  @Environment(Chats.self) private var chats
  @Environment(Overlays.self) private var overlays
  @Environment(Shell.self) private var shell
  let memo: ChatConversation

  var body: some View {
    ChatTalk(conversation: memo, empty: "", prompt: String(localized: "Write a note"), deleting: String(localized: "It goes from all your devices.")) {
      ChatHeader(title: ChatMemo.name, subtitle: String(localized: "Only you can open it"), subtitleIcon: "lock") {
        SlateIconButton(icon: "ellipsis", label: String(localized: "More"), action: menu)
      }
    } instead: {}
  }

  private func menu() {
    let id = memo.id
    var actions = [Overlays.Action(title: String(localized: "Search your memo"), icon: "search") { shell.push(ChatsRoute.search(id)) }]
    if chats.state.people?.room != nil {
      actions.append(.init(title: String(localized: "Pictures and files"), icon: "images") { shell.push(ChatsRoute.files(id)) })
    }
    if !memo.openPins.isEmpty {
      actions.append(.init(title: String(localized: "Kept at the top"), icon: "pin") { shell.push(ChatsRoute.pins(id)) })
    }
    actions.append(.init(title: String(localized: "Who can open it"), icon: "lock") { overlays.sheet { MemoDevices() } })
    overlays.alert(ChatMemo.name, actions: actions)
  }
}

/// Your memo in the list of chats, with its newest note.
struct MemoListRow: View {
  @Environment(Chats.self) private var chats
  @Environment(Shell.self) private var shell
  var query: String?

  var body: some View {
    if let memo = chats.state.memo {
      let last = chats.state.preview(ofMemo: memo)
      Button { shell.push(ChatsRoute.chat(memo.id)) } label: {
        ChatListRow(name: ChatMemo.name, preview: last.words, query: query, time: last.at.map { ChatTime.listed($0) }) { MemoTile() }
      }
      .buttonStyle(.plain)
    }
  }
}

struct MemoTile: View {
  var isLarge = false
  @ScaledMetric private var scale: CGFloat = 1

  var body: some View {
    let side: CGFloat = isLarge ? 56 : 36
    DesignIcon("notebook-pen", size: isLarge ? 26 : 16).foregroundStyle(Slate.chatAccent)
      .frame(width: side * scale, height: side * scale).background(Slate.chatTint, in: RoundedRectangle(cornerRadius: isLarge ? 14 : Slate.controlRadius))
  }
}

/// One note of your memo beside the time you added it: nobody else writes here, so it goes without a face and a bubble. A hold on it opens
/// what can be done with it.
struct NoteRow: View {
  @Environment(Chats.self) private var chats
  @Environment(AppStore.self) private var store
  @Environment(\.dynamicTypeSize) private var typeSize
  let row: ChatRow
  /// The words it was found by, which are marked.
  var found: String?
  /// Just jumped to, so it stands out for a moment.
  var lit = false
  /// Shows one of its files.
  var look: (ChatFile) -> Void = { _ in }
  var hold: () -> Void = {}

  /// As wide as a time gets here, so every note starts at the same place.
  private static let widest = ChatTime.clock(Calendar.current.date(bySettingHour: 22, minute: 0, second: 0, of: .now) ?? .now)

  var body: some View {
    let cards = ChatCards.links(in: row.text)
    let text = ChatLink.without(chats.github.commentsShown(cards), in: row.text)
    // Beside its time, the largest text would have room for a word a line.
    let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(alignment: .top, spacing: 10))
    VStack(alignment: .leading, spacing: 0) {
      if let day = row.day {
        ChatDivider(text: day).padding(.bottom, 6)
      }
      layout {
        ZStack(alignment: .trailing) {
          if !typeSize.isAccessibilitySize {
            Text(Self.widest).hidden()
          }
          Text(ChatTime.clock(row.sentAt))
        }
        .slateCaption().monospacedDigit().lineLimit(1).fixedSize().padding(.top, 2)
        VStack(alignment: .leading, spacing: 8) {
          if !text.isEmpty {
            MarkdownView(text: ChatLink.linked(text) { chats.github.url($0, store: store) }, size: 14, style: .conversation, tags: chats.github.tags(cards, store: store), found: found).foregroundStyle(Slate.foreground)
          }
          ChatMessageFiles(row: row, mine: true, first: false, width: .infinity, look: look, hold: held)
          if row.message?.editedAt != nil {
            Text("Edited").slateCaption()
          }
          ChatCards(text: row.text, from: row.from.login)
          if let outgoing = row.outgoing {
            ChatGoing(outgoing: outgoing, side: .leading)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        // As tall as its words: large text in a card would lose its last lines otherwise.
        .fixedSize(horizontal: false, vertical: true)
      }
      .padding(.vertical, 8)
      .background { Slate.warningSubtle.opacity(0.6).padding(.horizontal, -16).opacity(lit ? 1 : 0) }
      .contentShape(Rectangle())
      .onLongPressGesture(minimumDuration: 0.4, perform: held)
      .accessibilityElement(children: .contain)
      .accessibilityActions { Button("Keep, copy, edit and more", action: hold) }
    }
  }

  private func held() {
    guard row.message != nil else { return }
    UIImpactFeedbackGenerator(style: .light).impactOccurred()
    hold()
  }
}

extension Chats {
  /// What a hold on a note offers.
  func actions(for note: ChatMessage, _ overlays: Overlays, deleting: String, pin: (on: Bool, turn: () -> Void)?, edit: @escaping () -> Void) -> [Overlays.Action] {
    let files = note.files ?? []
    var actions: [Overlays.Action] = []
    if let pin {
      actions.append(.init(title: pin.on ? String(localized: "Don’t keep at the top") : String(localized: "Keep at the top"), icon: pin.on ? "pin-off" : "pin", perform: pin.turn))
    }
    if !note.text.isEmpty {
      actions.append(.init(title: String(localized: "Copy"), icon: "copy") {
        UIPasteboard.general.string = note.text
        overlays.show(toast: String(localized: "Copied"))
      })
    } else if files.count == 1, files[0].picture != nil {
      actions.append(.init(title: String(localized: "Copy"), icon: "copy") { [self] in copy(files[0], overlays) })
    }
    actions.append(.init(title: note.text.isEmpty ? String(localized: "Add words") : String(localized: "Edit"), icon: "pencil", perform: edit))
    actions.append(.init(title: String(localized: "Share"), icon: "share") { [self] in
      load(files, overlays) { Overlays.share((note.text.isEmpty ? [] : [note.text]) + $0) }
    })
    actions.append(.init(title: String(localized: "Delete"), destructive: true, icon: "trash-2") {
      overlays.alert(String(localized: "Delete this note?"), message: deleting, actions: [.init(title: String(localized: "Delete"), destructive: true) { [self] in act(.delete(note.id)) }])
    })
    return actions
  }
}

/// Over the notes, while this iPhone has no key for some of them: which devices bring it.
struct LockedNotes: View {
  @Environment(Chats.self) private var chats
  let count: Int

  var body: some View {
    HStack(spacing: 12) {
      DesignIcon("lock", size: 16).foregroundStyle(Slate.mutedForeground)
      VStack(alignment: .leading, spacing: 0) {
        Text(count == 1 ? String(localized: "1 note from your other devices is still locked here") : String(localized: "\(count) notes from your other devices are still locked here"))
          .slateText(.muted).foregroundStyle(Slate.foreground)
        Text(how).slateCaption()
      }
    }
    .padding(.horizontal, 14).padding(.vertical, 12).frame(maxWidth: .infinity, alignment: .leading)
    .overlay { RoundedRectangle(cornerRadius: Slate.insetRadius).strokeBorder(Slate.border, lineWidth: 1) }
    .padding(.top, 12).padding(.bottom, 4)
    .accessibilityElement(children: .combine)
  }

  private var how: String {
    // One that this iPhone doesn't talk to can't hand it a key.
    let others = chats.state.memoDevices.filter { !$0.thisDevice && $0.hasKeys != nil }.map(\.name)
    guard !others.isEmpty else { return String(localized: "Only a device that added them can open them here, and none of yours is on this server now.") }
    let names = others.formatted(.list(type: .or))
    return count == 1 ? String(localized: "Open Shifting on \(names). It opens here by itself.") : String(localized: "Open Shifting on \(names). They open here by themselves.")
  }
}

struct EmptyMemo: View {
  var body: some View {
    VStack(spacing: 8) {
      MemoTile(isLarge: true)
      Text("Your memo").slateText(SlateText(size: 18, line: 24, weight: .semibold, relativeTo: .headline)).foregroundStyle(Slate.foreground).padding(.top, 12).accessibilityAddTraits(.isHeader)
      Text("Notes, pictures and files, for you alone. They’re locked on your devices before they leave, so nobody else can open them.")
        .slateText(.muted).foregroundStyle(Slate.foreground).multilineTextAlignment(.center).frame(maxWidth: 280)
    }
    .padding(24)
  }
}

/// How your memo is locked, and which devices hold a key to it.
private struct MemoDevices: View {
  @Environment(Chats.self) private var chats

  var body: some View {
    SheetTitle(text: String(localized: "Locked on your devices"))
    Text("Every note, picture and file is locked before it leaves this iPhone. \(chats.host ?? String(localized: "Your server")) keeps it and can’t open it. It sees how big each one is, and when you added it.")
      .slateText(.muted).foregroundStyle(Slate.foreground)
    VStack(alignment: .leading, spacing: 8) {
      ForEach(Array(chats.state.memoDevices.enumerated()), id: \.offset) { _, device in
        HStack(spacing: 10) {
          DesignIcon(device.kind == .phone ? "smartphone" : "laptop", size: 16).foregroundStyle(Slate.mutedForeground)
          Text(device.name).foregroundStyle(Slate.foreground).frame(maxWidth: .infinity, alignment: .leading)
          Text(key(device)).foregroundStyle(Slate.mutedForeground).multilineTextAlignment(.trailing)
        }
        .slateText(.muted).accessibilityElement(children: .combine)
      }
    }
    Text("Only these devices hold a key. If you lose all of them, nobody can open your memo again, not even you.").slateText(.muted).foregroundStyle(Slate.mutedForeground)
  }

  private func key(_ device: HelperChat.Memo.Device) -> String {
    switch device.hasKeys {
    case _ where device.thisDevice: String(localized: "This iPhone")
    case true?: String(localized: "Has the key")
    case false?: String(localized: "Gets the key once it’s online and up to date")
    case nil: String(localized: "Can’t be checked from here")
    }
  }
}

/// All of your memo comes here while it's looked through: the server can't look for a word in it, or tell a picture from a file.
struct ReadsWholeMemo: ViewModifier {
  @Environment(Chats.self) private var chats
  let place: UUID

  func body(content: Content) -> some View {
    let state = chats.state
    let memo = state.link == .connected && !state.catching ? state.memo.flatMap { $0.id == place && !$0.log.whole && !$0.log.loading ? $0 : nil } : nil
    let next = memo?.messages.first?.number
    content.task(id: next) {
      guard let memo, let next else { return }
      // No faster than the server answers one person.
      try? await Task.sleep(for: .milliseconds(300))
      if !Task.isCancelled {
        chats.load(memo, before: next)
      }
    }
  }
}

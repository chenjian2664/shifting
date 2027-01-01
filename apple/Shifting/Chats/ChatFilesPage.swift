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

/// The pictures and the other files of a chat, of all of a group's topics, or of your memo, the newest first.
struct ChatFilesPage: View {
  @Environment(Chats.self) private var chats
  let id: UUID
  @State private var which = ChatFileList.Which.pictures
  @State private var looking: ChatSharedFile?
  @State private var asked: ContinuousClock.Instant?

  var body: some View {
    let state = chats.state
    let count = { (which: ChatFileList.Which) in state.files(which, in: id).map { " \($0.count.formatted())" } ?? "" }
    let list = state.files(which, in: id)
    let memo = state.memo.flatMap { $0.id == id ? $0 : nil }
    VStack(spacing: 0) {
      ChatHeader(title: String(localized: "Pictures and files"), subtitle: state.groups[id]?.name ?? state.conversations[id].map(state.place)) {}
      SlateSegments(options: [(.pictures, String(localized: "Pictures") + count(.pictures)), (.others, String(localized: "Files") + count(.others))], picked: $which)
        .fixedSize().frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16).padding(.vertical, 8)
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          if let list {
            ForEach(ChatFileStretch.of(list.files), id: \.name) { stretch in
              Section {
                if which == .pictures {
                  LazyVGrid(columns: Array(repeating: GridItem(spacing: 2), count: 3), spacing: 2) {
                    ForEach(stretch.files) { shared in ChatPictureTile(shared: shared) { looking = shared } }
                  }
                } else {
                  ForEach(stretch.files) { shared in ChatFileRow(shared: shared, own: memo != nil) { looking = shared } }
                }
              } header: {
                Text(stretch.name).slateText(SlateText(size: 13, line: 18, relativeTo: .footnote)).foregroundStyle(Slate.mutedForeground).accessibilityAddTraits(.isHeader)
                  .padding(EdgeInsets(top: 12, leading: 16, bottom: 6, trailing: 16))
              }
            }
            if memo?.log.whole == false {
              Spinner(size: 16, color: Slate.mutedForeground).frame(maxWidth: .infinity, minHeight: 52)
            } else if list.count == 0 {
              ChatNone(which == .pictures ? String(localized: "No pictures yet.") : String(localized: "No files yet."))
            } else if list.files.count < list.count {
              // The rest comes as this comes on screen.
              Spinner(size: 16, color: Slate.mutedForeground).frame(maxWidth: .infinity, minHeight: 52).id(list.page).onAppear { chats.list(list.key, page: list.page + 1) }
            }
          } else {
            ChatWaiting()
          }
        }
        .padding(.bottom, 24)
      }
    }
    .background(Slate.background)
    .toolbar(.hidden, for: .navigationBar)
    .showsChatFile($looking)
    .modifier(ReadsWholeMemo(place: id))
    .task(id: Known(ready: state.link == .connected && !state.catching, files: state.filesHeld(in: id))) {
      guard state.link == .connected, !state.catching else { return }
      // At most this often, however much comes and goes: each time costs everyone in the chat, and only one of them is behind it.
      if let asked {
        try? await Task.sleep(until: asked + .seconds(10))
      }
      guard !Task.isCancelled else { return }
      asked = .now
      chats.list(.init(which: .pictures, place: id))
      chats.list(.init(which: .others, place: id))
    }
  }

  private struct Known: Equatable {
    let ready: Bool
    let files: Set<UUID>
  }
}

/// Files that came in the same stretch of time.
struct ChatFileStretch {
  let name: String
  var files: [ChatSharedFile]

  static func of(_ files: [ChatSharedFile], now: Date = .now) -> [ChatFileStretch] {
    files.reduce(into: []) { stretches, file in
      let name = name(Date(milliseconds: file.sentAt), now: now)
      if stretches.last?.name == name {
        stretches[stretches.count - 1].files.append(file)
      } else {
        stretches.append(ChatFileStretch(name: name, files: [file]))
      }
    }
  }

  private static func name(_ date: Date, now: Date) -> String {
    let calendar = Calendar.current
    let week = { calendar.date(byAdding: .weekOfYear, value: $0, to: now).map { calendar.isDate(date, equalTo: $0, toGranularity: .weekOfYear) } == true }
    if calendar.isDate(date, inSameDayAs: now) {
      return String(localized: "Today")
    }
    return week(0) ? String(localized: "This week") : week(-1) ? String(localized: "Last week")
      : date.formatted(calendar.isDate(date, equalTo: now, toGranularity: .year) ? .dateTime.month(.wide) : .dateTime.month(.wide).year())
  }
}

private struct ChatPictureTile: View {
  @Environment(Chats.self) private var chats
  let shared: ChatSharedFile
  let show: () -> Void

  var body: some View {
    let hidden = chats.state.kept(shared)
    let covered = hidden != nil || chats.coversPictures(of: shared.from.id)
    Button(action: show) {
      Color.clear.aspectRatio(1, contentMode: .fit).overlay {
        if covered {
          Slate.muted.overlay { DesignIcon("image-off", size: 20).foregroundStyle(Slate.mutedForeground) }
        } else {
          ChatPicture(file: shared.file)
        }
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain).accessibilityLabel(hidden?.words ?? (covered ? String(localized: "A picture from someone who isn’t your friend") : shared.file.name))
  }
}

private struct ChatFileRow: View {
  @Environment(Chats.self) private var chats
  let shared: ChatSharedFile
  /// In your memo, which says when you added it.
  let own: Bool
  let show: () -> Void
  @State private var shown: ChatKept?

  var body: some View {
    if let hidden = chats.state.kept(shared), shown != hidden {
      ChatKeptText(why: hidden.words) { shown = hidden }.padding(.horizontal, 16).frame(minHeight: 56)
    } else {
      ChatFileLine(file: shared.file, from: own ? ChatTime.day(Date(milliseconds: shared.sentAt)) : shared.from.id == chats.me?.id ? String(localized: "You") : shared.from.login)
        .padding(.horizontal, 16).frame(minHeight: 56).contentShape(Rectangle()).onTapGesture(perform: show)
        .accessibilityElement(children: .contain).accessibilityAction(named: "Open", show)
    }
  }
}

/// Everything you sent that takes room on the server, the largest first; what you delete here goes for everyone.
struct ChatSentSheet: View {
  @Environment(Chats.self) private var chats
  @Environment(Overlays.self) private var overlays
  @State private var deleting: ChatFile?

  var body: some View {
    let list = chats.state.files[.init(which: .mine)]
    SheetTitle(text: String(localized: "What you sent"))
    if let room = chats.state.people?.room {
      VStack(alignment: .leading, spacing: 8) {
        ProgressView(value: Double(min(room.used, room.most)), total: Double(max(1, room.most))).tint(Slate.primary)
        Text("\(ChatText.size(room.used)) of \(ChatText.size(room.most)). Deleting a file here deletes it for everyone.").slateCaption()
      }
      // Deleting one makes room, which the server says.
      .onChange(of: room.used, initial: true) { chats.list(.init(which: .mine)) }
    }
    if let list {
      if list.count == 0 {
        ChatNone(String(localized: "You sent no pictures or files."))
      }
      LazyVStack(spacing: 0) {
        ForEach(list.files) { row($0) }
        if list.files.count < list.count {
          Button("Show more") { chats.list(list.key, page: list.page + 1) }.buttonStyle(SlateButtonStyle(kind: .ghost, wide: true))
        }
      }
    }
  }

  private func row(_ shared: ChatSharedFile) -> some View {
    let file = shared.file
    return HStack(spacing: 10) {
      Group {
        if file.picture == nil {
          DesignIcon(file.icon, size: 16).foregroundStyle(Slate.mutedForeground)
        } else {
          ChatPicture(file: file)
        }
      }
      .frame(width: 36, height: 36).background(Slate.muted).clipShape(RoundedRectangle(cornerRadius: Slate.controlRadius))
      VStack(alignment: .leading, spacing: 0) {
        Text(file.name).slateText(.muted).foregroundStyle(Slate.foreground).lineLimit(1).truncationMode(.middle)
        Text([shared.to, ChatTime.day(Date(milliseconds: shared.sentAt)), ChatText.size(file.size)].compactMap(\.self).joined(separator: " · ")).slateCaption().lineLimit(1)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      if deleting?.id == file.id {
        Button("Delete") { chats.act(.dropFile(file.id)) }.buttonStyle(SlateButtonStyle(kind: .destructive)).accessibilityHint("It goes for everyone you sent it to.")
      } else {
        SlateIconButton(icon: "trash-2", size: 16, label: String(localized: "Delete \(file.name)")) { deleting = file }.padding(-4)
      }
    }
    .frame(minHeight: 56)
  }
}

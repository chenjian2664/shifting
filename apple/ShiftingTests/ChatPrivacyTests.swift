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

struct ChatPrivacyTests {
  private let talk = UUID()
  private let sender = GitHubUser(id: 2, login: "sender")
  private let people = ChatPeople(privacy: ChatPrivacy(messages: .shared, requests: .anyone, findable: true, receipts: false, cover: true),
                                  notifications: ChatNotifications(direct: true, mentions: true, groups: false, showText: false),
                                  friends: [], incoming: [], outgoing: [], blocked: [])

  @Test func appliesReportsAndBlocksToCachedAndNewlyListedPicturesWithoutTheMessage() throws {
    let friend = ChatPerson(github: sender, shared: 1)
    let picture = ChatFile(id: UUID(), name: "photo.png", size: 10, picture: .init(width: 1, height: 1))
    let shared = ChatSharedFile(file: picture, conversation: talk, message: UUID(), number: 1, from: sender, sentAt: 1)
    let page = ChatFileList(which: .pictures, place: talk, page: 0, files: [shared], count: 1)
    var state = ChatState(people: people)
    let reader = GitHubUser(id: 1, login: "reader")
    state.apply(.conversation(ChatStanding(id: talk, status: .open, members: [.init(github: reader), .init(github: sender)], unread: 0, mentions: 0, muted: false)))
    state.people?.friends = [friend]
    state.apply(.listedFiles(page))
    let open = try #require(state.files(.pictures, in: talk)?.files.first)
    #expect(state.kept(open) == nil)
    state.people?.reported = [.init(message: shared.message, standing: .waiting)]
    #expect(state.kept(open) == .reported(.waiting))
    state.apply(.listedFiles(page))
    let listed = try #require(state.files(.pictures, in: talk)?.files.first)
    #expect(state.kept(listed) == .reported(.waiting))
    state.people?.reported = []
    state.people?.blocked = [friend]
    #expect(state.kept(open) == .blocked)
    let caption = ChatMessage(id: shared.message, number: 1, change: 1, from: sender, text: "Picture caption", sentAt: 1, deleted: false)
    #expect(state.kept(caption, in: nil) == .blocked)
  }

  @Test func anIncomingNoteUsesTheSameCoverWhereverItIsRead() {
    let request = ChatRequest(id: UUID(), person: ChatPerson(github: sender, shared: 1), note: "A note", askedAt: 1, offensive: true)
    var state = ChatState(people: people)
    #expect(state.kept(request) == .offensive)
    state.people?.privacy.cover = false
    #expect(state.kept(request) == nil)
    state.people?.privacy.cover = true
    state.people?.friends = [request.person]
    #expect(state.kept(request) == nil)
  }

  @Test func hidingATopicDropsCachedRepliesFromBothSearches() {
    var state = ChatState()
    let topic = ChatStanding.Topic(group: UUID(), name: "General", last: 2)
    let reply = ChatMessage(id: UUID(), number: 2, change: 2, from: sender, text: "Draft", thread: UUID(), sentAt: 1, deleted: false)
    let hit = ChatHit(conversation: talk, message: reply)
    func standing(_ status: ChatStanding.Status) -> ChatFrame {
      .conversation(ChatStanding(id: talk, status: status, members: [.init(github: sender)], topic: topic, unread: 0, mentions: 0, muted: false))
    }
    state.apply(standing(.open))
    state.apply(.searched(ChatSearched(query: "draft", page: 0, hits: [hit], more: false)))
    state.apply(.searched(ChatSearched(query: "draft", within: topic.group, page: 0, hits: [hit], more: false)))
    state.apply(standing(.hidden))
    state.apply(standing(.open))
    #expect(state.searched?.hits.isEmpty == true)
    #expect(state.searchedWithin?.hits.isEmpty == true)
  }

  @Test(arguments: [false, true]) func losingAGroupAlsoDropsItsSearchResultsAndFiles(afterReconnect: Bool) {
    let topic = ChatStanding.Topic(group: UUID(), name: "General", last: 1)
    let group = ChatGroup(id: topic.group, name: "Group", general: talk, people: [.init(github: sender, admin: true)], muted: false)
    let message = ChatMessage(id: UUID(), number: 1, change: 1, from: sender, text: "Draft", sentAt: 1)
    let hit = ChatHit(conversation: talk, message: message)
    let search = ChatFrame.searched(ChatSearched(query: "draft", page: 0, hits: [hit], more: false))
    let file = ChatSharedFile(file: ChatFile(id: UUID(), name: "draft.txt", size: 10), conversation: talk, message: message.id, number: 1, from: sender, sentAt: 1)
    let list = ChatFrame.listedFiles(ChatFileList(which: .others, place: group.id, page: 0, files: [file], count: 1))
    var state = ChatState()
    state.startRun()
    state.apply(.group(group))
    state.apply(.conversation(ChatStanding(id: talk, status: .open, members: [.init(github: sender)], topic: topic, unread: 0, mentions: 0, muted: false)))
    state.apply(.caughtUp)
    state.apply(.linked(ChatLinked(group: group.id, code: "invite")))
    state.apply(search)
    state.apply(.searched(ChatSearched(query: "draft", within: group.id, page: 0, hits: [hit], more: false)))
    state.apply(list)
    state.apply(.listedFiles(ChatFileList(which: .mine, page: 0, files: [file], count: 1)))
    #expect(state.searched?.hits == [hit] && state.files(.others, in: group.id)?.files == [file])
    if afterReconnect {
      state.startRun()
      state.apply(.caughtUp)
    } else {
      state.apply(.gone(group.id))
    }
    #expect(state.searched?.hits.isEmpty == true && state.searchedWithin?.hits.isEmpty == true)
    #expect(state.linked == nil && state.files(.others, in: group.id) == nil)
    // The last response to an earlier request can't restore the group.
    state.apply(search)
    state.apply(list)
    #expect(state.searched?.hits.isEmpty == true && state.files(.others, in: group.id) == nil)
    #expect(state.files[.init(which: .mine)]?.files == [file])
  }

  @Test func editsAndDeletesChangeBothSearchesEvenOutsideLoadedHistory() {
    let id = UUID()
    func message(_ change: Int, _ text: String, deleted: Bool = false) -> ChatMessage {
      ChatMessage(id: id, number: 1, change: change, from: sender, text: text, sentAt: 1, deleted: deleted)
    }
    let original = message(1, "Early draft")
    let hit = ChatHit(conversation: talk, message: original)
    var state = ChatState()
    state.apply(.conversation(ChatStanding(id: talk, status: .open, members: [.init(github: sender)], unread: 0, mentions: 0, muted: false)))
    let newer = ChatMessage(id: UUID(), number: 2, change: 2, from: sender, text: "Newer", sentAt: 2)
    state.apply(.messages(ChatPage(conversation: talk, messages: [newer], gap: false)))
    state.apply(.searched(ChatSearched(query: "draft", page: 0, hits: [hit], more: false)))
    state.apply(.searched(ChatSearched(query: "early", within: talk, page: 0, hits: [hit], more: false)))
    let edited = message(2, "Final draft")
    state.apply(.messages(ChatPage(conversation: talk, messages: [edited], gap: false)))
    state.apply(.messages(ChatPage(conversation: talk, messages: [original], gap: false)))
    #expect(state.message(id, in: talk) == nil)
    #expect(state.hits("draft", within: nil).hits.map(\.message) == [edited])
    #expect(state.hits("early", within: talk).hits.isEmpty)
    state.apply(.searched(ChatSearched(query: "draft", within: talk, page: 0, hits: [ChatHit(conversation: talk, message: edited)], more: false)))
    state.apply(.messages(ChatPage(conversation: talk, messages: [message(3, "", deleted: true)], gap: false)))
    #expect(state.hits("draft", within: nil).hits.isEmpty)
    #expect(state.hits("draft", within: talk).hits.isEmpty && state.searchedWithin?.query == "draft")

    // A search started before the deletion can return after it.
    state.apply(.messages(ChatPage(conversation: talk, messages: [message(3, "", deleted: true)], gap: false, before: 2)))
    state.apply(.searched(ChatSearched(query: "draft", page: 0, hits: [hit], more: false)))
    #expect(state.hits("draft", within: nil).hits.isEmpty)
  }
}

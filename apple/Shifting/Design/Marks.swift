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
import CryptoKit
import SwiftUI

/// The one avatar view: a repository owner's as a rounded square, or a person's (`login`) as a circle, as on the desktop. A
/// colored initial tile, or for a bot its mark, shows while the image loads and stays if it never arrives, so the line never
/// reflows. `repository` says which host the name belongs to; only GitHub.com names load an image.
struct Avatar: View {
  @Environment(AppStore.self) private var store
  let repository: String
  var login: String?
  /// It's a bot, for a login that lost its `[bot]`.
  var bot = false
  /// A bot's own picture, where the host gives it: its name leads to nobody, or to a stranger who has it too.
  var picture: String?
  var size: CGFloat = 16
  @ScaledMetric private var scale: CGFloat = 1
  @State private var image: UIImage?

  var body: some View {
    let name = login ?? repository.split(separator: "/").first.map(String.init) ?? repository
    let side = size * scale
    // Faces are all round, with one or two neutral letters until the image shows.
    let shape = Circle()
    let bot = bot || name.lowercased().hasSuffix("[bot]")
    // Sample data never goes to the network.
    let url = store.isPreview || !store.isOnGitHubCom(repository) ? nil : bot ? picture.flatMap(URL.init) : AvatarImages.url(name)
    ZStack {
      shape.fill(Slate.muted)
      // Not under the image, which may be partly transparent.
      if let shown = image ?? url.flatMap(AvatarImages.cached) {
        Image(uiImage: shown).resizable().scaledToFill().clipShape(shape)
      } else if bot {
        // Only Chats, whose people have no repository, draws a face.
        if repository.isEmpty {
          Image("Bot-bot").resizable().clipShape(shape)
        } else {
          BotFace(who: .bot, size: size)
        }
      } else {
        Text(name.prefix(login != nil ? 2 : 1).uppercased())
          .font(.custom("Geist-Regular", fixedSize: side * 0.42)).foregroundStyle(Slate.foreground)
      }
    }
    .frame(width: side, height: side)
    .accessibilityHidden(true)
    .task(id: url) {
      if let url {
        image = await AvatarImages.load(url)
      }
    }
  }
}

/// Every avatar image: one address per name whatever size it shows at, downloaded at most once a week, decoded and shrunk off
/// the main thread, then kept in memory and on disk, so a face known from an earlier run draws on the first frame instead of its
/// letter tile. A row that leaves the screen doesn't cancel a download others wait for.
@MainActor
enum AvatarImages {
  /// A repository's people are few and their faces rarely change, so a saved face is asked for again only after this long.
  static let refreshAfter: TimeInterval = 7 * 86400
  /// The faces kept on disk; the least recently downloaded go first.
  static let maximumFiles = 500
  private static let memory = NSCache<NSURL, UIImage>()
  private static var loading: [URL: Task<UIImage?, Never>] = [:]
  /// Addresses downloaded this run.
  private static var fresh: Set<URL> = []
  static var directory = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?.appending(path: "Avatars", directoryHint: .isDirectory)
  static var session = URLSession.shared

  /// `github.com/‹name›.png` redirects to the name's own avatar; `avatars.githubusercontent.com/‹name›` answers an organization
  /// with the default octocat. 120 px covers the largest avatar at 3x.
  static func url(_ name: String) -> URL? {
    name.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed).flatMap { URL(string: "https://github.com/\($0).png?size=120") }
  }

  static func cached(_ url: URL) -> UIImage? {
    if let image = memory.object(forKey: url as NSURL) {
      return image
    }
    guard let file = file(url), let image = UIImage(contentsOfFile: file.path) else { return nil }
    memory.setObject(image, forKey: url as NSURL)
    return image
  }

  /// Nil when it can't be read; a saved face or the tile stays, and the next appearance tries again.
  static func load(_ url: URL) async -> UIImage? {
    if fresh.contains(url) || savedRecently(url), let image = cached(url) {
      return image
    }
    let download = loading[url] ?? Task {
      defer { loading[url] = nil }
      guard let (data, response) = try? await session.data(from: url), (response as? HTTPURLResponse)?.statusCode == 200,
            let (image, png) = await Task.detached(operation: { () -> (UIImage, Data)? in
              guard let image = UIImage(data: data)?.preparingThumbnail(of: CGSize(width: 120, height: 120)), let png = image.pngData() else { return nil }
              return (image, png)
            }).value
      else { return nil }
      memory.setObject(image, forKey: url as NSURL)
      fresh.insert(url)
      if let file = file(url) {
        let limit = maximumFiles
        Task.detached(priority: .utility) {
          let folder = file.deletingLastPathComponent()
          try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
          try? png.write(to: file, options: .atomic)
          let saved = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
          // Each file's date is read once: a sort that reads them as it compares makes thousands of reads for a full folder.
          let oldest = saved.map { ($0, modified($0)) }.sorted { $0.1 < $1.1 }.map(\.0)
          for extra in oldest.prefix(max(0, saved.count - limit)) {
            try? FileManager.default.removeItem(at: extra)
          }
        }
      }
      return image
    }
    loading[url] = download
    return await download.value ?? cached(url)
  }

  private static func savedRecently(_ url: URL) -> Bool {
    file(url).map { Date.now.timeIntervalSince(modified($0)) < refreshAfter } ?? false
  }

  nonisolated static func modified(_ file: URL) -> Date {
    (try? file.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
  }

  static func file(_ url: URL) -> URL? {
    directory?.appending(path: SHA256.hash(data: Data(url.absoluteString.utf8)).map { String(format: "%02x", $0) }.joined() + ".png")
  }
}

/// A bot's mark: its icon, from 24 points up in a circle. `agent` is the product behind it, whose logo goes on the corner.
struct BotFace: View {
  /// `bot` is any other: one on GitHub that has no picture of its own.
  enum Who: String {
    case assistant, dev, reviewer, automation, bot

    var name: String {
      switch self {
      case .assistant: String(localized: "Assistant")
      case .dev: String(localized: "Dev agent")
      case .reviewer: String(localized: "Reviewer")
      case .automation: String(localized: "Automation")
      case .bot: String(localized: "Bot")
      }
    }

    var icon: String {
      switch self {
      case .assistant, .reviewer: "sparkles"
      case .dev: "code-xml"
      case .automation, .bot: "bot"
      }
    }
  }

  let who: Who
  var size: CGFloat = 24
  var agent: String?
  @ScaledMetric private var scale: CGFloat = 1

  var body: some View {
    let side = size * scale
    DesignIcon(who.icon, size: size < 24 ? size * 0.75 : size / 2).foregroundStyle(who.icon == "sparkles" ? Slate.brandText : Slate.foreground)
      .frame(width: side, height: side).background(size < 24 ? .clear : Slate.muted, in: Circle())
      .overlay(alignment: .bottomTrailing) {
        if let agent, AgentMark.brand(agent) != nil {
          AgentMark(agent: agent, size: size * 0.36).padding(size * scale * 0.07).background(Slate.background, in: Circle())
            .offset(x: side * 0.14, y: side * 0.07)
        }
      }
      .accessibilityHidden(true)
  }
}

/// What a bot says: its mark, then its name over the words, if any follow here. At the largest sizes the words start under the
/// mark, as beside it they would wrap a letter at a time.
struct Said<Words: View>: View {
  let who: BotFace.Who
  var agent: String?
  @ViewBuilder let words: Words
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    let name = Text(who.name).slateText(.ui.weight(.semibold)).foregroundStyle(Slate.foreground)
      .accessibilityLabel(agent.map { "\(who.name), \($0)" } ?? who.name)
    if typeSize.isAccessibilitySize {
      VStack(alignment: .leading, spacing: 4) {
        HStack(spacing: UnderWords.gap) {
          BotFace(who: who, size: UnderWords.face, agent: agent)
          name
        }
        words
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    } else {
      HStack(alignment: Words.self == EmptyView.self ? .center : .top, spacing: UnderWords.gap) {
        BotFace(who: who, size: UnderWords.face, agent: agent)
        VStack(alignment: .leading, spacing: 2) {
          name
          words
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      }
    }
  }
}

/// Lines a row up with a bot's words above it, where `on`.
struct UnderWords: ViewModifier {
  static let face: CGFloat = 28
  static let gap: CGFloat = 10
  var on = true
  @Environment(\.dynamicTypeSize) private var typeSize
  @ScaledMetric private var scale: CGFloat = 1

  func body(content: Content) -> some View {
    content.padding(.leading, on && !typeSize.isAccessibilitySize ? Self.face * scale + Self.gap : 0)
  }
}

/// The host's mark in a row tile, as the desktop's settings show it: GitHub's in the text colour, GitLab's in its orange.
struct HostTile: View {
  let provider: HostingAccount.Provider
  @ScaledMetric private var scale: CGFloat = 1

  var body: some View {
    Image("Host-\(provider.rawValue.lowercased())").resizable().scaledToFit().frame(width: 16 * min(scale, 1.6), height: 16 * min(scale, 1.6))
      .foregroundStyle(Slate.foreground).accessibilityHidden(true).slateTile(32)
  }
}

/// The agent's company mark, as the desktop shows it beside Claude, Codex or DeepSeek; nothing for an agent it doesn't know.
struct AgentMark: View {
  let agent: String
  var size: CGFloat = 14
  @ScaledMetric private var scale: CGFloat = 1

  var body: some View {
    if let brand = Self.brand(agent) {
      Image("Provider-\(brand)").resizable().scaledToFit().frame(width: size * scale, height: size * scale).accessibilityHidden(true)
    }
  }

  static func brand(_ agent: String) -> String? {
    let name = agent.lowercased()
    if name.hasPrefix("claude") {
      return "claude"
    }
    if name.hasPrefix("deepseek") {
      return "deepseek"
    }
    return name.hasPrefix("codex") || name.hasPrefix("openai") || name.hasPrefix("gpt") ? "openai" : nil
  }
}

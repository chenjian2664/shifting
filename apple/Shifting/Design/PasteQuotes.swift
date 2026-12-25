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
import SwiftUI
import UIKit

extension View {
  /// For a field whose words go to an agent: a paste longer than a name comes in quotation marks, since somebody else may have written
  /// it. The Mac takes nothing in them for a request of the user's, who takes them away when the words are their own. Goes right on
  /// the field, and does nothing while `on` is false, as for words to people.
  func quotesPastes(_ text: String, on: Bool = true) -> some View {
    modifier(QuotesPastes(text: text, on: on))
  }
}

private struct QuotesPastes: ViewModifier {
  let text: String
  let on: Bool
  @State private var quotes = PasteQuotes()

  func body(content: Content) -> some View {
    content
      .background { PastePlace(quotes: quotes, on: on) }
      .onChange(of: text) { before, now in
        // More than one letter less: words were cut out, not typed over.
        if now.count + 1 < before.count {
          quotes.cut = before
        }
      }
  }
}

/// Lies behind the field, which SwiftUI doesn't hand out, and gives it the delegate once it's typed in.
private struct PastePlace: UIViewRepresentable {
  let quotes: PasteQuotes
  let on: Bool

  func makeUIView(context _: Context) -> Place {
    Place()
  }

  func updateUIView(_ place: Place, context _: Context) {
    place.quotes = on ? quotes : nil
  }

  final class Place: UIView {
    var quotes: PasteQuotes?

    override init(frame: CGRect) {
      super.init(frame: frame)
      isUserInteractionEnabled = false
      for name in [UITextView.textDidBeginEditingNotification, UITextField.textDidBeginEditingNotification] {
        NotificationCenter.default.addObserver(self, selector: #selector(began), name: name, object: nil)
      }
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
      nil
    }

    @objc private func began(_ note: Notification) {
      guard let quotes, let window, let field = note.object as? any UIView & UITextPasteConfigurationSupporting, field.window === window,
            field.convert(field.bounds, to: nil).intersects(convert(bounds, to: nil)) else { return }
      field.pasteDelegate = quotes
    }
  }
}

final class PasteQuotes: NSObject, UITextPasteDelegate {
  /// The field's words before some were cut out of it. Put in again, they are still the user's.
  var cut = ""

  func textPasteConfigurationSupporting(_ field: any UITextPasteConfigurationSupporting, combineItemAttributedStrings items: [NSAttributedString],
                                        for _: UITextRange) -> NSAttributedString
  {
    let text = items.map(\.string).joined()
    let words = (field as? UITextView)?.text ?? (field as? UITextField)?.text ?? ""
    // What stands in quotation marks there is somebody else's, also the second time.
    let own = [words, cut].contains { $0.replacing(/“[^”]*”?/, with: "”").contains(text) }
    // Without the field's own style, the words would stand there in the system's font.
    let style = (field as? UITextView)?.typingAttributes ?? (field as? UITextField)?.defaultTextAttributes
    return NSAttributedString(string: own ? text : Self.quoted(text), attributes: style)
  }

  /// As the Mac's `pasted.ts` has it: fewer than four words are a name, an address or a link, which the user picked out themselves.
  nonisolated static func quoted(_ text: String) -> String {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    let words = trimmed.split(separator: /[\s\p{Cf}]+/.matchingSemantics(.unicodeScalar)).count
    // Scripts that set no spaces between words, with about two letters to a word.
    let unspaced = trimmed.matches(of: /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}]/).count
    return Double(words) + Double(unspaced) / 2 < 4 ? text : "“\(trimmed.replacing(/[“”„‟]/, with: "\""))”"
  }
}

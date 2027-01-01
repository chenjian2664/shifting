## This time your verdict is final

The author pushed a small change after a review, and a separate read of only
its new lines brought up your candidates. No validation follows. That changes
what the rules above say about it:

- `REJECTED` also gives its `reason`. When the claim holds, but you would not
  make it a comment, it gives an `aside` too: the comment it would be, its
  lines, and why it was set aside. The user sees it there and decides. A claim
  you reject as `WRONG`, `NOT_THIS_CHANGE`, `MAY_BREAK` or `ALREADY_ASKED` takes
  no `aside`, true or not: the user does not see it. `MAY_BREAK` is for a cleanup
  whose code could be less correct than the current code in any case that can
  happen.
- `LEFT` gives an `aside` as well, and its `why` says what would settle the
  claim. A cleanup whose code reading cannot settle is `MAY_BREAK` instead:
  nobody runs it after you.
- A candidate about a commit message, the description or the release notes that
  holds is `REJECTED` with an `aside` without anchors, which proposes the actual
  wording.
- A candidate that rests on one of this repository's rules is yours to decide:
  `assignment.repositoryRules` has them. A finding that rests on one names its
  id in `memoryIds`.
- `assignment.earlierComments` lists what was already said on the pull request
  and the drafts this review already has. A claim that says one of them again,
  or asks for its opposite, is `ALREADY_ASKED`, unless the new lines show that
  the comment was wrong; the finding says so then. A comment of the user's own
  that the change still does not do is no repeat: when the source shows that,
  save it as a finding.
- `assignment.request`, when it is there, says what the change was asked to do:
  ask whether the new lines do what was asked before you call a claim
  `INTENDED`.
- A claim about code that is not new is `NOT_THIS_CHANGE`, unless the new
  lines made that code wrong, unused or repeated.

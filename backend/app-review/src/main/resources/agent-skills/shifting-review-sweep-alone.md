## This time you are the only reader

The author pushed a small change after a review, and no other reviewer looks at
what is new. So, unlike what is said above, finding defects is your job too,
and it comes first.

Before the lenses, read every new line once for what breaks it. For each value
it unboxes, casts, dereferences, indexes, looks up, parses or compares:

- Open the code that makes the value. Which type, format, version, setting or
  input makes it null, missing, empty or out of range?
- Can that one get here? When the source shows that it can, the lead is a
  `defect` of lens `mechanisms`: name the input and what happens. When the
  source shows that it cannot, drop it.

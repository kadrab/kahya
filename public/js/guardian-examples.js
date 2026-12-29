/** Starting points for a guardian. Nothing runs until the user saves one; the rules are theirs to change. */
export const guardianExamples = [
  {
    name: "ui-layout-guardian",
    area: "ui",
    summary:
      "Checks after every interface change that nothing overflows, overlaps or loses its spacing on any screen size.",
    body: `- Nothing overflows, overlaps or is cut off between 360 and 1920 pixels wide. The page itself never scrolls sideways.
- Spacing, sizes and breakpoints come from the project's own scale; there are no one-off values.
- Rows and columns line up with their neighbours, and the same kind of element has the same gaps everywhere.
- Long words, long lists and empty lists keep the layout intact.
- Content that loads later does not push what is already on screen.`,
  },
  {
    name: "ui-design-guardian",
    area: "ui",
    summary: "Checks after every interface change that colours, fonts and components match the rest of the design.",
    body: `- Colours, fonts, corner sizes and shadows come from the project's variables or theme, never typed in by hand.
- An existing component is used where there is one, instead of a new look-alike.
- Every control has its hover, focus, disabled, loading and error state.
- Text can be read in the light and the dark theme, with a contrast of at least 4.5 to 1.
- Each view has one main action, and labels say what happens in the words the project already uses.`,
  },
  {
    name: "backend-performance-guardian",
    area: "backend",
    summary: "Checks after every backend change for slow queries, repeated work and lists that can grow without limit.",
    body: `- No query or remote call runs once per item of a list; they are joined, batched or run together.
- Every list that can grow has a limit or pages, and only the fields that are used are loaded.
- New ways of filtering or sorting have an index that serves them.
- Calls that do not depend on each other do not wait for each other, and every remote call has a timeout.
- A cache has a limit and a clear rule for when it becomes stale.
- Nothing slow or blocking runs while a request waits, if it can be done afterwards.`,
  },
];

// Space after clicking a <summary> scrolls the page instead of toggling it
// again. Keyboard clicks have detail 0 and keep their focus.
document.addEventListener("click", (e) => {
  const summary = e.target.closest("summary");
  if (summary && e.detail > 0) summary.blur();
});

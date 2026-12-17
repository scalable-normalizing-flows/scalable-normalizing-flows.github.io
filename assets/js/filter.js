// Filter Publications by topic. Other groups' papers are opt-in on each visit.
(function () {
  const includeOthers = document.getElementById("include-other-groups");
  if (!includeOthers) return;
  const buttons = document.querySelectorAll(".publication-filters [data-cat]");
  const rows = document.querySelectorAll("#publication-list .publication-row");
  const all = document.querySelector('.publication-filters [data-cat="All"]');
  let active = all;

  function render() {
    if (!includeOthers.checked && active.hasAttribute("data-other-only")) active = all;
    for (const button of buttons) {
      button.hidden = button.hasAttribute("data-other-only") && !includeOthers.checked;
      const selected = button === active;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-pressed", String(selected));
    }
    for (const row of rows) {
      const inScope = includeOthers.checked || !row.hasAttribute("data-other-group");
      const matchesTopic = active === all || row.dataset.categories.split(",").includes(active.dataset.cat);
      row.hidden = !(inScope && matchesTopic);
    }
  }

  for (const button of buttons) {
    button.addEventListener("click", () => {
      active = button;
      render();
    });
  }
  includeOthers.checked = false;
  includeOthers.addEventListener("change", render);
  render();
})();

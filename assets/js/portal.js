(() => {
  const menu = document.querySelector(".mobile-nav");
  document.addEventListener("click", event => {
    if (menu.open && (!menu.contains(event.target) || event.target.closest("a"))) menu.open = false;
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && menu.open) {
      menu.open = false;
      menu.querySelector("summary").focus();
    }
  });

  const button = document.querySelector(".motion-control");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const visible = new Set();
  let enabled = !reduced.matches;
  const diagram = document.getElementById("starflow-sampling");
  const diagramButton = document.querySelector(".diagram-playback");
  let diagramEnabled = enabled;

  function setGlobalMotion(value) {
    enabled = value;
    diagramEnabled = value;
    updateMotion();
  }

  function updateMotion() {
    const label = enabled ? "Pause animations" : "Play animations";
    button.setAttribute("aria-label", label);
    button.title = label;
    button.classList.toggle("is-playing", enabled);
    for (const video of visible) {
      if (document.hidden || !(video === diagram ? diagramEnabled : enabled)) {
        video.pause();
      } else if (video.paused) {
        video.play().catch(error => {
          if (error.name === "NotAllowedError" && video.id === "cover-motion" && enabled) {
            setGlobalMotion(false);
          }
        });
      }
    }
  }
  const videos = document.querySelectorAll("main video");
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target);
        else {
          visible.delete(entry.target);
          entry.target.pause();
        }
      }
      updateMotion();
    });
    videos.forEach(video => observer.observe(video));
  } else {
    videos.forEach(video => visible.add(video));
  }
  if (diagram && diagramButton) {
    diagram.controls = false;
    diagram.defaultPlaybackRate = 0.65;
    diagram.playbackRate = diagram.defaultPlaybackRate;
    diagramButton.hidden = false;
    function updateDiagramButton() {
      diagramButton.textContent = diagram.paused ? "Play animation" : "Pause animation";
    }
    diagram.addEventListener("play", updateDiagramButton);
    diagram.addEventListener("pause", updateDiagramButton);
    diagram.addEventListener("emptied", updateDiagramButton);
    diagramButton.addEventListener("click", () => {
      diagramEnabled = diagram.paused;
      if (diagramEnabled) diagram.play().catch(updateDiagramButton);
      else diagram.pause();
      updateDiagramButton();
    });
  }
  button.addEventListener("click", () => setGlobalMotion(!enabled));
  reduced.addEventListener("change", () => setGlobalMotion(!reduced.matches));
  document.addEventListener("visibilitychange", updateMotion);
  button.hidden = false;
  updateMotion();
})();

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
  const diagrams = new Map();
  let enabled = !reduced.matches;

  function setGlobalMotion(value) {
    enabled = value;
    for (const diagram of diagrams.values()) diagram.enabled = value;
    updateMotion();
  }

  function motionEnabled() {
    return enabled || [...diagrams.values()].some(diagram => diagram.enabled);
  }

  function updateMotion() {
    const active = motionEnabled();
    const label = active ? "Pause animations" : "Play animations";
    button.setAttribute("aria-label", label);
    button.title = label;
    button.classList.toggle("is-playing", active);
    for (const video of visible) {
      const diagram = diagrams.get(video);
      if (document.hidden || !(diagram?.enabled ?? enabled)) {
        video.pause();
      } else if (video.paused) {
        video.play().catch(error => {
          if (error.name === "NotAllowedError") {
            if (video.id === "cover-motion" && enabled) setGlobalMotion(false);
            else if (diagram?.enabled) {
              diagram.enabled = false;
              updateMotion();
            }
          }
        });
      }
    }
  }

  for (const card of document.querySelectorAll(".starflow-diagram")) {
    const video = card.querySelector("video");
    const toggle = card.querySelector(".diagram-playback");
    const name = card.querySelector("h3").textContent.toLowerCase();
    const diagram = { enabled };
    diagrams.set(video, diagram);
    video.controls = false;
    if (video.id === "starflow-sampling") {
      video.defaultPlaybackRate = 0.65;
      video.playbackRate = video.defaultPlaybackRate;
    }
    card.querySelector(".diagram-tools").hidden = false;
    function updateButton() {
      const action = video.paused ? "Play" : "Pause";
      toggle.textContent = action;
      toggle.setAttribute("aria-label", `${action} ${name} video`);
    }
    function start() {
      diagram.enabled = true;
      const bounds = video.getBoundingClientRect();
      if (bounds.bottom <= 0 || bounds.top >= window.innerHeight) {
        video.scrollIntoView({ block: "center", behavior: "instant" });
      }
      updateMotion();
    }
    video.addEventListener("play", updateButton);
    video.addEventListener("pause", updateButton);
    video.addEventListener("emptied", updateButton);
    toggle.addEventListener("click", () => {
      if (video.paused) start();
      else {
        diagram.enabled = false;
        updateMotion();
      }
    });
    card.querySelector(".diagram-replay").addEventListener("click", () => {
      video.currentTime = 0;
      start();
    });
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
  button.addEventListener("click", () => setGlobalMotion(!motionEnabled()));
  reduced.addEventListener("change", () => setGlobalMotion(!reduced.matches));
  document.addEventListener("visibilitychange", updateMotion);
  button.hidden = false;
  updateMotion();
})();

(() => {
  const selector = ".safe-l.safe-b.touch-none-all.pointer-events-auto.absolute.rounded-full";

  function prepareSliders() {
    for (const slider of document.querySelectorAll(selector)) {
      if (slider.dataset.steeringReady) continue;

      const scale = Number(window.peykani?.settings?.buttonScale) || 1;
      slider.style.width = `calc(clamp(170px, 34vw, 280px) * ${scale})`;
      slider.style.height = `calc(clamp(46px, 8vh, 60px) * ${scale})`;
      slider.setAttribute("aria-label", "فرمان؛ برای چپ و راست کشیدن");
      slider.dataset.steeringReady = "true";
    }
  }

  new MutationObserver(prepareSliders).observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
  prepareSliders();

  function updateThumb(slider, clientX) {
    const bounds = slider.getBoundingClientRect();
    const startX = Number(slider.dataset.steeringStartX);
    const value = Math.max(-1, Math.min(1, (clientX - startX) / (bounds.width * 0.4)));
    const position = 50 + value * 35;
    slider.style.setProperty("--steering-thumb-x", `${position}%`);
    slider.setAttribute("aria-valuetext", `${Math.round(value * 100)}%`);
  }

  function resetThumb(slider) {
    delete slider.dataset.steeringPointer;
    delete slider.dataset.steeringStartX;
    delete slider.dataset.steeringActive;
    slider.style.setProperty("--steering-thumb-x", "50%");
    slider.setAttribute("aria-valuetext", "0%");
  }

  document.addEventListener("pointerdown", (event) => {
    if (!(event.target instanceof Element)) return;
    const slider = event.target.closest(selector);
    if (!slider) return;

    slider.dataset.steeringPointer = String(event.pointerId);
    slider.dataset.steeringStartX = String(event.clientX);
    slider.dataset.steeringActive = "true";
    slider.setAttribute("aria-label", "فرمان؛ برای چپ و راست کشیدن");
    slider.style.setProperty("--steering-thumb-x", "50%");
    slider.setAttribute("aria-valuetext", "0%");
  });

  document.addEventListener("pointermove", (event) => {
    const slider = document.querySelector(`${selector}[data-steering-pointer="${event.pointerId}"]`);
    if (slider) updateThumb(slider, event.clientX);
  });

  for (const eventName of ["pointerup", "pointercancel"]) {
    document.addEventListener(eventName, (event) => {
      const slider = document.querySelector(`${selector}[data-steering-pointer="${event.pointerId}"]`);
      if (slider) resetThumb(slider);
    });
  }
})();

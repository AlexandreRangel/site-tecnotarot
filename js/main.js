// Bootstrap & Hero Particle Logo Video Controls
document.addEventListener("DOMContentLoaded", async () => {
  if (window.TecnoI18n) await window.TecnoI18n.init();
  if (window.TecnoParallax) window.TecnoParallax.init();
  if (window.TecnoDailyDraw) window.TecnoDailyDraw.init();
  if (window.TecnoAudio) window.TecnoAudio.init();
  if (window.TecnoDecks) await window.TecnoDecks.init();
  if (window.TecnoWorldMap) window.TecnoWorldMap.init();

  // Hero particle logo video controls
  const vid = document.getElementById("hero-logo-video");
  const soundBtn = document.getElementById("hero-sound-btn");
  const replayBtn = document.getElementById("hero-replay-btn");
  if (vid && soundBtn) {
    soundBtn.addEventListener("click", () => {
      const willUnmute = vid.muted;
      if (willUnmute && window.TecnoAudio) {
        window.TecnoAudio.stopGenerative();
        window.TecnoAudio.stopPreview();
      }
      vid.muted = !willUnmute;
      if (vid.paused) vid.play().catch(() => {});
      const t = window.TecnoI18n ? window.TecnoI18n.t : (k) => k;
      soundBtn.textContent = vid.muted ? `🔇 ${t("hero.videoSoundOff")}` : `🔊 ${t("hero.videoSoundOn")}`;
    });
  }
  if (vid && replayBtn) {
    replayBtn.addEventListener("click", () => {
      vid.currentTime = 0;
      vid.play().catch(() => {});
    });
  }
});

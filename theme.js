(function () {
  const data = {
    spring: { name: "SPRING", glyph: "✦", label: "春日主题" },
    summer: { name: "SUMMER", glyph: "☼", label: "夏日主题" },
    autumn: { name: "AUTUMN", glyph: "◒", label: "秋日主题" },
    winter: { name: "WINTER", glyph: "✧", label: "冬日主题" }
  };
  const monthSeason = () => { const month = new Date().getMonth() + 1; if (month >= 3 && month <= 5) return "spring"; if (month >= 6 && month <= 8) return "summer"; if (month >= 9 && month <= 11) return "autumn"; return "winter"; };
  const saved = localStorage.getItem("stackside-season");
  let current = data[saved] ? saved : monthSeason();
  const apply = (season, persist) => { current = season; document.body.dataset.season = season; const item = data[season]; const index = Object.keys(data).indexOf(season) + 1; document.querySelectorAll("#seasonStatus").forEach((node) => { node.textContent = persist ? item.label : `${item.label} · 自动主题`; }); const glyph = document.querySelector("#seasonGlyph"); if (glyph) glyph.textContent = item.glyph; const seasonTitle = document.querySelector("#seasonTitle"); if (seasonTitle) seasonTitle.textContent = `${item.name} / 0${index}`; const coreGlyph = document.querySelector("#seasonCoreGlyph"); if (coreGlyph) coreGlyph.textContent = item.glyph; const coreName = document.querySelector("#seasonCoreName"); if (coreName) coreName.textContent = item.name; if (persist) localStorage.setItem("stackside-season", season); };
  apply(current, Boolean(saved));
  document.querySelectorAll("[data-theme-cycle]").forEach((button) => button.addEventListener("click", () => { const seasons = Object.keys(data); const next = seasons[(seasons.indexOf(current) + 1) % seasons.length]; apply(next, true); }));
  document.querySelector("[data-menu-toggle]")?.addEventListener("click", () => document.querySelector(".knowledge-nav")?.classList.toggle("open"));
})();

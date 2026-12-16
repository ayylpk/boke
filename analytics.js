(function () {
  const config = window.BLOG_CONFIG || {};
  if (!config.umamiScriptUrl || !config.umamiWebsiteId) return;
  const script = document.createElement("script");
  script.defer = true;
  script.src = config.umamiScriptUrl;
  script.dataset.websiteId = config.umamiWebsiteId;
  document.head.appendChild(script);
})();

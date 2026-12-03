/**
 * Loads PostHog and records page views, only on the live domain so local previews stay out of the data.
 * Reads the project key, API host and domain from the script tag's data attributes.
 * Adds PostHog's loader to the page, which sends events to PostHog and sets a first-party cookie.
 *
 * @param {HTMLScriptElement} tag - The script tag that loaded this file
 * @returns {void}
 */
const startAnalytics = (tag) => {
  const { key, host, domain } = tag.dataset;
  if (location.hostname !== domain) return;

  const loader = document.createElement("script");
  loader.async = true;
  loader.crossOrigin = "anonymous";
  loader.src = `${host.replace(".i.posthog.com", "-assets.i.posthog.com")}/static/array.js`;
  loader.addEventListener("load", () => window.posthog.init(key, { api_host: host }));
  document.head.append(loader);
};

startAnalytics(document.currentScript);

# Privacy Policy

## EH Monitor

**Last updated:** March 14, 2026

### Data Collection

EH Monitor does **not** collect, store, or transmit any personal data or telemetry.

### What the Extension Accesses

EH Monitor connects only to endpoints you explicitly configure:

- **JMX mode:** Connects to the JMX host and port specified in your VS Code settings to read EHCache or Caffeine cache MBeans.
- **Custom / Mapped mode:** Makes HTTP requests to the endpoint URL specified in your VS Code settings.

All data retrieved (cache metrics) is processed locally within VS Code and displayed in the dashboard. No data is sent to any third-party service.

### Network Requests

The extension makes the following network requests:

1. **Your configured endpoint** — to fetch cache metrics (JMX or HTTP, as configured by you).
2. **cdn.jsdelivr.net** — to load the Chart.js library in the dashboard webview.

No other network requests are made.

### Data Storage

Cache metrics history is stored locally in VS Code's workspace state so that chart data persists across panel close/reopen and editor restarts. This data stays entirely on your machine and can be cleared at any time using the **Clear** button in the dashboard. No data is persisted beyond your VS Code settings and workspace state.

### Contact

If you have questions about this privacy policy, please open an issue at [https://github.com/martin5211/EHMonitor/issues](https://github.com/martin5211/EHMonitor/issues).

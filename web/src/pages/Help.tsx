export function HelpPage() {
  const appUrl = location.origin + location.pathname;
  const shortcutText = `${appUrl}?url=`;
  return (
    <div className="narrow">
      <h1>Help</h1>

      <section className="panel">
        <h2>Desktop Chrome: the extension</h2>
        <ol>
          <li><a href="sideboard-extension.zip" download>Download the extension</a> and unzip it into a folder you keep (not a synced cloud folder).</li>
          <li>Open <code>chrome://extensions</code>, turn on <strong>Developer mode</strong>, click <strong>Load unpacked</strong> and pick the folder that contains <code>manifest.json</code>.</li>
          <li>Pin it via the puzzle-piece icon. Save a page by clicking the icon or pressing Alt+Shift+S (Option+Shift+S on Mac).</li>
          <li>Updating: unzip the new version over the same folder, then click the reload arrow on the extension's card.</li>
        </ol>
        <p className="small muted">The icon shows ✓ on pages you've saved, and ! on saved pages without a snapshot. Click it to capture one.</p>
      </section>

      <section className="panel">
        <h2>Android</h2>
        <ol>
          <li>In Chrome, open this site and sign in.</li>
          <li>Menu ⋮ → <strong>Add to Home screen</strong> (or <strong>Install app</strong>).</li>
          <li>On a product page: ⋮ → <strong>Share</strong> → <strong>Sideboard</strong>.</li>
        </ol>
      </section>

      <section className="panel">
        <h2>iPhone and iPad: the "Log Product" Shortcut</h2>
        <ol>
          <li>Shortcuts app → <strong>+</strong> → rename to <code>Log Product</code>.</li>
          <li>Details → turn on <strong>Show in Share Sheet</strong>; accept only <strong>URLs</strong> and <strong>Safari web pages</strong>.</li>
          <li>Add action <strong>URL Encode</strong> (input: Shortcut Input).</li>
          <li>Add action <strong>Text</strong> containing this, followed by the <strong>URL Encoded Text</strong> variable:
            <code className="block">{shortcutText}</code>
          </li>
          <li>Add action <strong>Open URLs</strong> (input: Text). Tap Done.</li>
          <li>On a product page: Share → <strong>Log Product</strong>. Choose <strong>Always Allow</strong> the first time.</li>
        </ol>
      </section>

      <section className="panel">
        <h2>Tabs (boards)</h2>
        <p className="small">Each tab in the Library shows the items with one tag, so you can keep a board per project (e.g. "Colby Cabins", "my house"). Click <strong>+</strong> to open a tab: pick an existing tag or type a new one. Click <strong>×</strong> to close a tab; the tag and its items are kept. To put items on a board, give them its tag (check items, then Add tag).</p>
      </section>

      <section className="panel">
        <h2>AI suggestions</h2>
        <ol>
          <li>Connect your AI assistant once. In Claude: Customize → Connectors → + → add a custom connector named <code>Sideboard</code> with this URL, then approve on the Sideboard page that opens:
            <code className="block">https://bptjjkwscsiosaclbsul.supabase.co/functions/v1/mcp</code>
            Gemini (Settings → Connected Apps → Add a custom app) and ChatGPT (custom connectors) take the same URL.
          </li>
          <li>In the Library, filter to a tag (or check specific items) and click <strong>Ask AI</strong>. Choose whether it covers the checked items or all items with the selected tags, pick what you want (find similar, cheaper, compare items, describe my taste...), edit the request, save.</li>
          <li>In your AI assistant, say: <code>Check Sideboard for suggestion requests and process them.</code></li>
          <li>Results appear under <a href="#/suggestions">Suggestions</a>. <strong>Keep</strong> adds an item to your library; <strong>Dismiss</strong> (with an optional reason) teaches the AI what to avoid.</li>
        </ol>
        <p className="small">Comparisons and other written answers appear as the AI's note on the request. Your taste profiles are under <a href="#/taste">My taste</a>, where you can read and edit them.</p>
        <p className="small muted">The AI only sees your own items. It can add suggestions and taste profiles but cannot change or delete your items.</p>
      </section>

      <section className="panel">
        <h2>Signing in</h2>
        <p className="small">New users (approved email addresses only): choose "Create an account" on the sign-in screen and pick a password. Use the same email and password on every computer, phone and in the extension; your items follow you everywhere. Each account sees only its own items.</p>
      </section>
    </div>
  );
}

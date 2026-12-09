// Template for the runtime configuration file a host serves next to index.html.
//
// Copy it to runtime-config.js in the deployment directory, put the project's
// publishable key in it, and make sure the served index.html loads it:
//
//   <script src="runtime-config.js"></script>
//
// The key below is a fake example, not a key. Never put a service-role or
// sb_secret_ key here: the application refuses one, and it would hand every
// visitor full database access.
window.__TPMS_CONFIG__ = {
  supabasePublishableKey: 'sb_publishable_EXAMPLE_REPLACE_ME'
};

# Security policy

## Protect your API key

MAVYREN AI needs an APInex API key for model requests. Enter the key only in the application's connection settings. Do not hard-code it in JavaScript, HTML, JSON, README files, screenshots, Git commits, or GitHub Issues.

The Electron main process stores the key using `safeStorage` when the operating system supports encryption. This does not make it safe to publish the key or share local application data.

## If a key is exposed

1. Revoke the exposed key in your APInex account immediately.
2. Create a replacement key.
3. Remove the secret from the repository and its Git history if it was committed.
4. Check APInex usage for unexpected requests.

## Reporting a vulnerability

Do not publish active secrets or personal data in a public issue. For private projects, contact the repository owner privately.

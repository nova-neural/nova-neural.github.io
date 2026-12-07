const test = require('node:test');
const assert = require('node:assert/strict');
const { buildProjectZip } = require('./desktop-tools');

test('builds a readable ZIP structure for a small project', () => {
  const result = buildProjectZip({
    name: 'NOVA Demo',
    files: [
      { path: 'index.html', content: '<h1>Hello NOVA</h1>' },
      { path: 'src/app.js', content: 'console.log("hello");' }
    ]
  });
  assert.equal(result.filename, 'NOVA Demo.zip');
  assert.equal(result.fileCount, 2);
  assert.equal(result.buffer.readUInt32LE(0), 0x04034b50);
  assert.equal(result.buffer.readUInt32LE(result.buffer.length - 22), 0x06054b50);
});

test('rejects directory traversal and absolute paths', () => {
  assert.throws(() => buildProjectZip({ name: 'Bad', files: [{ path: '../outside.txt', content: 'x' }] }));
  assert.throws(() => buildProjectZip({ name: 'Bad', files: [{ path: 'C:/outside.txt', content: 'x' }] }));
});

test('rejects duplicate paths and oversized projects', () => {
  assert.throws(() => buildProjectZip({ name: 'Bad', files: [
    { path: 'Readme.md', content: 'one' },
    { path: 'readme.md', content: 'two' }
  ] }));
  assert.throws(() => buildProjectZip({ name: 'Bad', files: [{ path: 'big.txt', content: 'x'.repeat(2 * 1024 * 1024 + 1) }] }));
});

test('rejects credentials and private keys but allows env examples', () => {
  for (const path of ['.env', '.env.production', 'secrets.json', 'credentials.json', 'id_rsa', 'certs/client.pem', 'private/app.key']) {
    assert.throws(() => buildProjectZip({ name: 'Sensitive', files: [{ path, content: 'secret' }] }));
  }
  assert.equal(buildProjectZip({ name: 'Safe', files: [
    { path: '.env.example', content: 'PUBLIC_VALUE=example' },
    { path: 'README.md', content: 'Safe demo' }
  ] }).fileCount, 2);
});

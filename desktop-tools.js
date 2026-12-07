const MAX_FILES = 50;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 10 * 1024 * 1024;

function cleanProjectName(value) {
  const name = String(value || 'NOVA-Project')
    .normalize('NFC')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 64);
  return name || 'NOVA-Project';
}

function cleanArchivePath(value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('В архиве найден файл без имени.');
  const normalized = value.normalize('NFC').replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-z]:/i.test(normalized) || normalized.includes('\0')) {
    throw new Error('В архиве найден недопустимый абсолютный путь.');
  }
  const parts = normalized.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || /[<>:"|?*\x00-\x1f]/.test(part) || /[. ]+$/.test(part))) {
    throw new Error('Недопустимый путь файла в проекте: ' + value);
  }
  return parts.join('/');
}

function isSensitiveProjectPath(relativePath) {
  const basename = relativePath.split('/').pop().toLowerCase();
  if (basename === '.env') return true;
  if (basename.startsWith('.env.') && basename !== '.env.example') return true;
  if ([
    '.netrc', '.npmrc', '.pypirc', '.git-credentials',
    'id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa',
    'credentials.json', 'service-account.json'
  ].includes(basename)) return true;
  if (/\\.(?:pem|key|p12|pfx|p7b|p7c|jks|keystore)$/i.test(basename)) return true;
  if (/^(?:secrets?|credentials?)(?:[._-].*)?$/i.test(basename)) return true;
  return false;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc ^= buffer[i];
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { dosTime, dosDate };
}

function buildProjectZip(bundle) {
  const projectName = cleanProjectName(bundle?.name);
  if (!Array.isArray(bundle?.files) || bundle.files.length < 1 || bundle.files.length > MAX_FILES) {
    throw new Error('Проект должен содержать от 1 до ' + MAX_FILES + ' текстовых файлов.');
  }

  const seen = new Set();
  let totalBytes = 0;
  const files = bundle.files.map(item => {
    const relativePath = cleanArchivePath(item?.path);
    if (isSensitiveProjectPath(relativePath)) throw new Error('В ZIP нельзя включать файл с потенциальными секретами: ' + relativePath);
    const key = relativePath.toLocaleLowerCase('en-US');
    if (seen.has(key)) throw new Error('В проекте повторяется путь: ' + relativePath);
    seen.add(key);
    if (typeof item?.content !== 'string') throw new Error('Содержимое файла должно быть текстом: ' + relativePath);
    const data = Buffer.from(item.content, 'utf8');
    if (data.length > MAX_FILE_BYTES) throw new Error('Файл слишком большой (максимум 2 МБ): ' + relativePath);
    totalBytes += data.length;
    if (totalBytes > MAX_TOTAL_BYTES) throw new Error('Проект превышает общий лимит 10 МБ.');
    return { path: projectName + '/' + relativePath, name: Buffer.from(projectName + '/' + relativePath, 'utf8'), data, crc: crc32(data) };
  });

  const { dosTime, dosDate } = dosDateTime();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(file.crc, 14);
    localHeader.writeUInt32LE(file.data.length, 18);
    localHeader.writeUInt32LE(file.data.length, 22);
    localHeader.writeUInt16LE(file.name.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, file.name, file.data);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(file.crc, 16);
    centralHeader.writeUInt32LE(file.data.length, 20);
    centralHeader.writeUInt32LE(file.data.length, 24);
    centralHeader.writeUInt16LE(file.name.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, file.name);

    offset += localHeader.length + file.name.length + file.data.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return {
    filename: projectName + '.zip',
    fileCount: files.length,
    buffer: Buffer.concat([...localParts, centralDirectory, end])
  };
}

module.exports = { buildProjectZip, cleanProjectName, cleanArchivePath };

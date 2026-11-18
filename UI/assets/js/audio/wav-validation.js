const MAX_WAV_FILE_SIZE = 50 * 1024 * 1024;

function getWavFileError(file) {
  if (!file.name.toLowerCase().endsWith(".wav")) {
    return {
      code: "UNSUPPORTED_FILE_TYPE",
      message: "Unsupported file type. Please select a .wav file.",
    };
  }

  if (file.size === 0) {
    return {
      code: "EMPTY_FILE",
      message: "The selected WAV file is empty. Please choose a non-empty recording.",
    };
  }

  if (file.size > MAX_WAV_FILE_SIZE) {
    return {
      code: "FILE_TOO_LARGE",
      message: "The selected WAV file is larger than 50 MB. Please choose a file that is 50 MB or smaller.",
    };
  }

  return null;
}

// Keep the synchronous API and messages because the single-file upload still uses them.
export function validateWavFile(file) {
  return getWavFileError(file)?.message ?? null;
}

function hasValidWavHeader(bytes) {
  return bytes.length === 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45;
}

export async function validateWavFileResult(file) {
  let error = getWavFileError(file);

  if (!error) {
    try {
      // Read only the WAV header because we only need a basic content check.
      const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
      if (!hasValidWavHeader(bytes)) {
        error = {
          code: "INVALID_WAV_CONTENT",
          message: "The selected file does not have a valid RIFF/WAVE header.",
        };
      }
    } catch {
      error = {
        code: "FILE_READ_FAILED",
        message: "The selected WAV file could not be read.",
      };
    }
  }

  return {
    name: file.name,
    size: file.size,
    valid: error === null,
    code: error?.code ?? null,
    message: error?.message ?? null,
  };
}

export async function validateWavBatch(files) {
  const snapshot = Array.from(files);
  const results = [];
  let validCount = 0;

  // Validate separately so one bad file does not stop the rest of the batch.
  for (const [index, file] of snapshot.entries()) {
    const result = await validateWavFileResult(file);
    results.push({ index, ...result });
    if (result.valid) validCount++;
  }

  return { results, validCount, invalidCount: results.length - validCount };
}

# Image Upload Security

## Overview

This document describes the checks on **organization logo** uploads: at setup and in Organization Settings. Member photos, documents and other uploads go through their own checks; see [File Storage Hardening](docs/FILE_STORAGE_HARDENING.md).

---

## Threat Model

### Attack Vectors Addressed

1. **Script Injection (XSS)**
   - SVG files containing embedded JavaScript
   - Malicious metadata with executable code
   - HTML injection via crafted image files

2. **File Type Spoofing**
   - Renaming malicious files with image extensions
   - Falsifying MIME types in HTTP headers
   - Magic byte manipulation

3. **Resource Exhaustion (DoS)**
   - Decompression bombs (small compressed, huge decompressed)
   - Oversized file uploads filling database storage
   - High-dimension images causing memory exhaustion

4. **Privacy Leaks**
   - EXIF data containing GPS coordinates
   - Camera information and timestamps
   - User identifying metadata

5. **Malformed Image Exploits**
   - Buffer overflows in image processing libraries
   - Integer overflows in dimension calculations
   - Null byte injection

---

## Security Layers

### Layer 1: Frontend Validation (First Line of Defense)

**Location**: `/frontend/src/modules/onboarding/utils/validation.ts`

**Checks**:

- ✅ MIME type validation
- ✅ File extension whitelist (`.png`, `.jpg`, `.jpeg`)
- ✅ File size limit (5MB, with a warning above 2MB)
- ✅ SVG blocking

**Limitations**:

- Can be bypassed by modifying browser requests
- **Not sufficient alone** - defense in depth required

---

### Layer 2: Server-Side Validation (Critical Defense)

**Locations**: `/backend/app/services/upload_scanning.py` (the entry point,
`scan_and_validate_logo`) and `/backend/app/utils/image_validator.py`

#### Malware Scan

Every logo is scanned with ClamAV before it is opened. A detection is refused
and written to the audit log as `upload_malware_detected`. With scanning on, an
upload is refused while the scanner cannot be reached.

---

#### Magic Byte Validation

```python
# Uses python-magic library
mime_type = magic.from_buffer(image_bytes)

# Whitelist only
ALLOWED_MIME_TYPES = {
    'image/png': 'PNG',
    'image/jpeg': 'JPEG',
}
```

**What it prevents**:

- File extension spoofing (e.g., `malware.exe` renamed to `logo.png`)
- MIME type header falsification
- Files masquerading as images

---

#### Image Format Verification

```python
# Open with Pillow and verify integrity
image = Image.open(buffer)
image.verify()  # Validates image structure
image.load()    # Triggers decompression
```

**What it prevents**:

- Malformed images
- Non-image files
- Corrupted or crafted files designed to exploit parsers

---

#### Decompression Bomb Detection

```python
# Pillow configuration
Image.MAX_IMAGE_PIXELS = 178956970  # ~13000x13000

# Auto-detects decompression bombs
try:
    image.load()
except Image.DecompressionBombError:
    raise ImageValidationError("Potential decompression bomb detected")
```

**What it prevents**:

- Small compressed images (e.g., 1KB) that decompress to massive size (e.g., 100GB)
- Memory exhaustion attacks
- Server crashes

---

#### Metadata Stripping & Re-encoding

```python
# Strip ALL metadata
output_image = image  # a PNG with transparency stays RGBA; others become RGB
output_image.save(output_buffer, format=format_name, optimize=True)
```

**What it prevents**:

- Privacy leaks (GPS, camera info, timestamps)
- Metadata-based exploits
- Embedded malicious content in EXIF fields

**What gets removed**:

- EXIF data
- GPS coordinates
- Camera make/model
- Software used
- User comments
- Copyright info
- All non-essential metadata

---

#### Size & Dimension Limits

```python
MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024  # 5MB
MAX_DIMENSION = 4096  # Max width or height
MIN_DIMENSION = 16   # Minimum size
```

**What it prevents**:

- Storage exhaustion (database filling up)
- Bandwidth consumption
- Memory allocation attacks
- Tiny images used for tracking

---

#### Format Blacklist

```python
BLOCKED_FORMATS = {
    'SVG',   # Can contain JavaScript
    'GIF',   # Can be animated, potential for exploits
    'TIFF',  # Complex format, multiple CVEs
    'BMP',   # Uncompressed, unnecessarily large
    'ICO',   # Not needed for logos
    'WEBP',  # Reduce attack surface
}
```

**Why these are blocked**:

- **SVG**: XML-based, can embed `<script>` tags and execute JavaScript
- **GIF**: Animation frames can be used for steganography or malicious payloads
- **TIFF**: Complex format with history of buffer overflow vulnerabilities
- **BMP**: Inefficient, no compression, large file sizes
- **WEBP**: Less common, narrows attack surface

> **Note (2026-06-09):** Intentional rejections now surface their precise reason. Previously, an `ImageValidationError` raised inside `_validate_mime_type` / `_open_and_validate_image` was caught by the same method's broad `except Exception` and re-wrapped into a misleading "Failed to detect file type" / "Invalid or corrupted image" message. A disallowed upload now returns the exact cause (e.g., `Unsupported image type: image/gif. Only PNG and JPEG are allowed.`). Behavior covered by `backend/tests/test_image_validator.py`.

---

### Layer 3: Database Storage

**Location**: `/backend/alembic/versions/20260207_0400_fix_logo_column_size.py`

```sql
ALTER TABLE organizations MODIFY logo LONGTEXT;
```

**Type**: `LONGTEXT` (up to 4GB)

**Why LONGTEXT**:

- Base64 encoding increases size by ~33%
- 250KB PNG → ~330KB base64
- TEXT (64KB) was too small
- MEDIUMTEXT (16MB) would work but LONGTEXT provides future-proofing

**Database-level protection**:

- Content is base64 string (not raw binary)
- Written through SQLAlchemy as a bound parameter
- No file system access (stays in database)

---

## Security Workflow

### Complete Validation Pipeline

```
┌─────────────────────────────────────────────────────┐
│ 1. User Selects File                                │
│    - Browser file picker                            │
└─────────────────┬───────────────────────────────────┘
                  │
┌─────────────────▼───────────────────────────────────┐
│ 2. Frontend Validation                              │
│    ✓ MIME type check                                │
│    ✓ Extension check (.png, .jpg only)              │
│    ✓ Size limit (5MB)                               │
│    ✓ SVG blocked                                    │
└─────────────────┬───────────────────────────────────┘
                  │
┌─────────────────▼───────────────────────────────────┐
│ 3. Base64 Encoding                                  │
│    - Convert to data URI                            │
│    - Include in API request                         │
└─────────────────┬───────────────────────────────────┘
                  │
┌─────────────────▼───────────────────────────────────┐
│ 4. API Request to Backend                           │
│    POST /api/v1/onboarding/session/department       │
│    POST /api/v1/onboarding/session/organization     │
└─────────────────┬───────────────────────────────────┘
                  │
┌─────────────────▼───────────────────────────────────┐
│ 5. Server-Side Validation (ImageValidator)          │
│    ✓ Malware scan (ClamAV)                          │
│    ✓ Base64 decode                                  │
│    ✓ Magic byte verification (python-magic)         │
│    ✓ File size check (5MB limit)                    │
│    ✓ Format verification (Pillow)                   │
│    ✓ Decompression bomb detection                   │
│    ✓ Dimension validation (16px-4096px)             │
└─────────────────┬───────────────────────────────────┘
                  │
┌─────────────────▼───────────────────────────────────┐
│ 6. Image Sanitization                               │
│    ✓ Open with Pillow                               │
│    ✓ Strip ALL metadata (EXIF, GPS, etc.)           │
│    ✓ RGB, or RGBA for a transparent PNG             │
│    ✓ Re-encode with optimal settings                │
│    ✓ No original data preserved                     │
└─────────────────┬───────────────────────────────────┘
                  │
┌─────────────────▼───────────────────────────────────┐
│ 7. Re-encode to Base64                              │
│    - Clean image only                               │
│    - Proper data URI format                         │
│    - Metadata-free                                  │
└─────────────────┬───────────────────────────────────┘
                  │
┌─────────────────▼───────────────────────────────────┐
│ 8. Store in Database                                │
│    - LONGTEXT column (organizations.logo)           │
│    - Base64 string only                             │
│    - No file system access                          │
└─────────────────┬───────────────────────────────────┘
                  │
┌─────────────────▼───────────────────────────────────┐
│ 9. Render in Frontend                               │
│    <img src={logo} />                               │
│    - Browser handles rendering                      │
│    - CSP headers prevent script execution           │
└─────────────────────────────────────────────────────┘
```

---

## Attack Scenarios & Mitigations

### Scenario 1: SVG with Embedded JavaScript

**Attack**:

```xml
<svg onload="alert('XSS')">
  <script>maliciousCode();</script>
</svg>
```

**Mitigations**:

1. ✅ Frontend blocks SVG files (extension check)
2. ✅ Backend blocks SVG format (magic byte check)
3. ✅ Even if bypassed, `<img>` tag doesn't execute SVG scripts
4. ✅ CSP headers prevent inline script execution

**Result**: ✅ Attack prevented at multiple layers

---

### Scenario 2: Decompression Bomb

**Attack**:

- Upload 1KB PNG file
- File decompresses to 100GB when opened
- Causes server memory exhaustion

**Mitigations**:

1. ✅ Pillow detects decompression bombs automatically
2. ✅ `Image.MAX_IMAGE_PIXELS` limit enforced
3. ✅ Dimension limits (4096x4096 max)

**Result**: ✅ Exception raised, upload rejected

---

### Scenario 3: File Type Spoofing

**Attack**:

```bash
mv malware.exe logo.png
# Upload as "logo.png"
```

**Mitigations**:

1. ✅ Magic byte verification reads actual file content
2. ✅ Pillow.open() fails on non-image files
3. ✅ Whitelist-only approach (PNG/JPEG only)

**Result**: ✅ Rejected as "Unsupported image type"

---

### Scenario 4: EXIF GPS Data Leak

**Attack**:

- Upload photo taken with smartphone
- EXIF contains GPS coordinates of user's home
- Privacy leak

**Mitigations**:

1. ✅ All EXIF data stripped during re-encoding
2. ✅ Re-saved from pixel data only (no metadata written)

**Result**: ✅ Clean image saved, no privacy leak

---

### Scenario 5: Malformed JPEG Exploit

**Attack**:

- Crafted JPEG with buffer overflow exploit
- Targets vulnerability in image processing library

**Mitigations**:

1. ✅ Pillow pinned in `backend/requirements.txt` and checked by the Security Scan job
2. ✅ Image.verify() validates structure
3. ✅ Image.load() triggers parsing safely
4. ✅ Re-encoding produces clean image

**Result**: ✅ Either rejected or sanitized

---

## Code Integration

### Backend Endpoints

**File**: `/backend/app/api/v1/onboarding.py`

```python
from app.services.upload_scanning import scan_and_validate_logo

# Scan, then validate and re-encode
validated_logo = await scan_and_validate_logo(db, data.logo, user=None)
```

Organization Settings (`/backend/app/api/v1/endpoints/organizations.py`) uses
the same function, passing the signed-in user.

**Effect**: All logo uploads automatically validated and sanitized

---

### Error Handling

```python
try:
    clean_logo = await scan_and_validate_logo(db, base64_data, user=user)
except HTTPException as e:
    # Returns 400 Bad Request with descriptive error
    # Examples:
    # - "Invalid image: Image too large: 7.50MB (max 5.0MB)"
    # - "Invalid image: Unsupported image type: image/svg+xml. Only PNG and JPEG are allowed."
    # - "Invalid image: Potential decompression bomb detected. Image rejected."
```

**User-friendly errors**: Clear messages about what went wrong

---

## Testing Recommendations

### Manual Testing

1. **Valid Images**:
   - ✅ Upload 100KB PNG → Should work
   - ✅ Upload 2MB JPEG → Should work
   - ✅ Upload square logo → Should work
   - ✅ Upload rectangular logo → Should work

2. **Size Limits**:
   - ❌ Upload 10MB PNG → Should be rejected
   - ❌ Upload 8000x8000 image → Should be rejected
   - ❌ Upload 5x5 tiny image → Should be rejected

3. **Format Validation**:
   - ❌ Rename `.exe` to `.png` → Should be rejected
   - ❌ Upload SVG file → Should be rejected
   - ❌ Upload GIF file → Should be rejected

4. **Malicious Content**:
   - ❌ Upload image with GPS EXIF → Should strip metadata
   - ❌ Upload decompression bomb → Should be rejected

---

## Dependencies

### Python Libraries

- **Pillow** — image processing
- **python-magic** — file type detection

The versions are pinned in `backend/requirements.txt`. CI's Backend Security
Scan reports a pinned version with a known vulnerability.

---

## Performance Considerations

### Database Storage

- **Base64 overhead**: ~33% size increase
- **250KB PNG** → **330KB base64**
- **With LONGTEXT**: Plenty of room (4GB limit)

---

## Future Enhancements

### Potential Additions

- **Resizing**: a large logo is re-encoded but not made smaller.

---

## Compliance

### Privacy (GDPR/CCPA)

✅ **EXIF stripping ensures**:

- No GPS coordinates stored
- No camera/device info leaked
- No timestamp metadata retained

### Security Standards

✅ **OWASP Top 10 Coverage**:

- A03:2021 - Injection: ✅ SVG refused, and the value is stored through a bound parameter
- A04:2021 - Insecure Design: ✅ Defense in depth architecture
- A05:2021 - Security Misconfiguration: ✅ Secure defaults

---

## References

- [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- [Pillow Security Documentation](https://pillow.readthedocs.io/en/stable/reference/Image.html#PIL.Image.MAX_IMAGE_PIXELS)
- [CWE-434: Unrestricted Upload of File with Dangerous Type](https://cwe.mitre.org/data/definitions/434.html)

---

## Conclusion

The implemented image upload security provides **defense in depth** with multiple independent layers:

1. ✅ Frontend validation (UX)
2. ✅ Magic byte verification (spoofing prevention)
3. ✅ Format whitelisting (attack surface reduction)
4. ✅ Decompression bomb detection (DoS prevention)
5. ✅ Metadata stripping (privacy + security)
6. ✅ Re-encoding (sanitization)
7. ✅ Dimension limits (resource protection)

**Security posture**: ✅ Strong protection against all identified attack vectors

**Maintenance**: Keep dependencies updated, monitor security advisories

---

**Last Updated**: 2026-12-23

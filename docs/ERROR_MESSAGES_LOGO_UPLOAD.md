# Logo Upload Error Messages

Why a logo was refused and what to change. The rules are in
[SECURITY_IMAGE_UPLOADS.md](../SECURITY_IMAGE_UPLOADS.md).

## Limits

| Limit      | Value                                      |
| ---------- | ------------------------------------------ |
| Type       | PNG or JPEG, checked by content            |
| File size  | Up to 5 MB in the wizard, 2 MB in Settings |
| Dimensions | 16 to 4096 pixels on each side             |

A logo is checked by the same server code (`validate_logo_image`) in both places
it can be set:

- **The setup wizard**, on the Organization step. The file is checked when it is
  chosen, and again by the server when the step is saved.
- **Organization Settings → General → Profile.** Choosing a new logo saves it
  straight away. It is shown only after the server accepts it. This screen takes
  files up to 2 MB. A logo stored before these checks existed is not re-checked
  until it is changed, so the rest of the profile can still be saved.

The accepted image is re-encoded before it is stored. Emails link to it rather
than embedding it: see
[The Department Logo Is Missing From Emails](./TROUBLESHOOTING.md#the-department-logo-is-missing-from-emails).

## When Choosing the File (Setup Wizard)

These appear at once and nothing is sent to the server. They come from
`isValidImageFile` in `frontend/src/modules/onboarding/utils/validation.ts`.

| Message                                                | Cause                                | What to do                                |
| ------------------------------------------------------ | ------------------------------------ | ----------------------------------------- |
| `Upload a PNG or JPG image`                            | The file is another type             | Export the logo as PNG or JPEG            |
| `The logo must be smaller than 5MB`                    | The file is over 5 MB                | Shrink or compress it                     |
| `The file name must end in .png, .jpg, or .jpeg`       | The name has another ending, or none | Rename the file to match its type         |
| `This image is large. A smaller one will load faster.` | Between 2 MB and 5 MB                | Nothing is wrong. The logo is accepted    |
| `Could not read that image. Try a different file.`     | The browser could not open the file  | Save the image again, or use another copy |

## When the Server Checks It

Each message starts with `Invalid image: `. They come from
`backend/app/utils/image_validator.py`, with HTTP status 400.

| Message after `Invalid image: `                                      | Cause                                                         | What to do                                           |
| -------------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------- |
| `Image too large: 7.50MB (max 5.0MB)`                                | The file is over 5 MB                                         | Shrink or compress it                                |
| `Unsupported image type: image/webp. Only PNG and JPEG are allowed.` | The content is another type, whatever the name says           | Convert it to PNG or JPEG. Renaming it does not help |
| `Image too small: 8x8. Minimum 16x16`                                | Under 16 pixels on a side                                     | Use a larger version                                 |
| `Image too large: 8000x8000. Maximum 4096x4096`                      | Over 4096 pixels on a side                                    | Resize it                                            |
| `Potential decompression bomb detected. Image rejected.`             | A small file that would unpack to an enormous picture         | Use another copy of the logo                         |
| `Invalid or corrupted image`                                         | The file is damaged                                           | Open it in an image editor and save it again         |
| `… format is not allowed for security reasons`                       | A blocked format, such as SVG or GIF                          | Convert it to PNG or JPEG                            |
| `Image file is empty`                                                | The file has no content                                       | Choose the right file                                |
| `Invalid base64 encoding` / `Failed to detect file type`             | The upload was damaged on the way, or the check itself failed | Try again. The reason is in the backend log          |

These can also appear:

- `Logo must be under 2 MB`. Settings refused the file before sending it. Shrink
  or compress it.
- `Upload the logo as a PNG or JPEG file rather than a link.` The logo sent to
  `PATCH /api/v1/organization/profile` was a web address. The server has to hold
  the file to check it and to serve it to emails.
- `That image could not be used as the logo.` Settings shows this when the server
  gave no reason.
- An upload is also scanned for malware when scanning is on. Those refusals carry
  the codes LB-UPLD-004 and LB-UPLD-005: see
  [ERROR_CODES.md](./ERROR_CODES.md#file-uploads-lb-upld).

An error notice stays on the screen until it is closed. After a refusal in
Settings the old logo stays in place.

## Checking It by Hand

```bash
# Over 5 MB: "The logo must be smaller than 5MB"
dd if=/dev/zero of=large.png bs=1M count=10

# Not an image: "Upload a PNG or JPG image"
echo test > notes.txt
```

The server's own checks are covered by `backend/tests/test_image_validator.py`.

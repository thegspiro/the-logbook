/*
 * Fits each form placed on a page to its height. The form is a page of the
 * members' address in a frame, and says how tall it is each time that changes
 * (frontend/src/hooks/useEmbedHeight.ts).
 */
window.addEventListener("message", function (event) {
  var height = event.data && event.data.type === "logbook:form-height" && Number(event.data.height);
  if (!(height > 0 && height < 20000)) return;
  document.querySelectorAll("iframe.form-frame").forEach(function (frame) {
    if (event.source === frame.contentWindow && event.origin === new URL(frame.src).origin) {
      frame.height = Math.ceil(height);
    }
  });
});

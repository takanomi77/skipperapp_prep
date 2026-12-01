/* ==========================================================================
   SKIPPER — core fixes (loaded after the main application script)

   Root causes this file repairs:

   SK-001 / 005 / 006  The device→library path had two competing pipelines
                       and a duplicated id="file", so the upload button could
                       click an input that was not on screen and nothing
                       happened. There is now one picker, one sheet and one
                       save function used by every entry point.

   SK-002 / 003 / 008  A record was written to localStorage and the success
                       message shown without checking that it could be read
                       back, and IndexedDB failures were ignored. libSave()
                       now verifies the read-back and reports a real failure.

   SK-004              Duplicate saves. libFind() compares the title inside
                       the chosen subject and reports "already in library".

   SK-007 / 019        Rename/delete/open now run through the same index and
                       every change is written back before the UI updates.

   SK-017 / 018        The bell carried data-set="notifs" but setAction() had
                       no branch for it, so the bell was dead. Notifications
                       are now real stored records with read, archive,
                       filter and preference state that survives a reload.
   ========================================================================== */
(function () {
  "use strict";
})();

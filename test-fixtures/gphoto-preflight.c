// Test-only dyld interposition: no USB device or real shutter is used.
#include <gphoto2/gphoto2.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include "../camera-helper/ptp-events.h"
static int wait_event(Camera *c, int timeout, CameraEventType *type, void **data, GPContext *ctx) {
  (void)c; (void)timeout; (void)ctx; const char *mode = getenv("BOOTH_EVENT_FIXTURE"); *data = NULL; static int count; ++count;
  fprintf(stderr, "FIXTURE_EVENT_READ\n");
  if (!strcmp(mode, "quiet")) *type = GP_EVENT_TIMEOUT;
  else if (!strcmp(mode, "slow")) { usleep(2100000); *type = GP_EVENT_TIMEOUT; }
  else if (!strcmp(mode, "battery-file") && count <= 3) *type = (CameraEventType)BOOTH_PTP_SAFE_PROPERTY_EVENT;
  else if (!strcmp(mode, "battery") || !strcmp(mode, "battery-storm") || !strcmp(mode, "untrusted")) *type = (!strcmp(mode, "battery") && count > 3) ? GP_EVENT_TIMEOUT : (CameraEventType)BOOTH_PTP_SAFE_PROPERTY_EVENT;
  else if (!strcmp(mode, "unknown")) { *type = GP_EVENT_UNKNOWN; *data = strdup("PTP Property 00005001 changed, \"batterylevel\" to \"50%\""); }
  else if (!strcmp(mode, "complete")) *type = GP_EVENT_CAPTURE_COMPLETE;
  else { CameraFilePath *p = calloc(1, sizeof *p); strcpy(p->folder, "/fixture"); strcpy(p->name, "old.jpg"); *type = GP_EVENT_FILE_ADDED; *data = p; }
  return GP_OK;
}
static int get_abilities(CameraAbilitiesList *list, int n, CameraAbilities *abilities) {
  int r = gp_abilities_list_get_abilities(list, n, abilities);
  if (r >= GP_OK && !strcmp(getenv("BOOTH_EVENT_FIXTURE"), "untrusted")) abilities->reserved8 = 0;
  return r;
}
static int get_file(Camera *c, const char *folder, const char *name, CameraFileType type, CameraFile *file, GPContext *ctx) {
  (void)c; (void)folder; (void)name; (void)type; (void)ctx;
  if (!strcmp(getenv("BOOTH_EVENT_FIXTURE"), "fetchfail")) return GP_ERROR_IO;
  const char sample[] = "fixture-stale-bytes"; char *copy = malloc(sizeof sample - 1); memcpy(copy, sample, sizeof sample - 1);
  return gp_file_set_data_and_size(file, copy, sizeof sample - 1);
}
static int capture(Camera *c, CameraCaptureType type, CameraFilePath *file, GPContext *ctx) {
  (void)c; (void)type; (void)file; (void)ctx; fprintf(stderr, "FIXTURE_CAPTURE_CALLED\n"); return GP_ERROR;
}
__attribute__((used)) static struct { const void *replacement; const void *original; } interpose[] __attribute__((section("__DATA,__interpose"))) = {
  {(const void*)wait_event,(const void*)gp_camera_wait_for_event}, {(const void*)get_file,(const void*)gp_camera_file_get}, {(const void*)capture,(const void*)gp_camera_capture}, {(const void*)get_abilities,(const void*)gp_abilities_list_get_abilities}
};

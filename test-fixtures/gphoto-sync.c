// Test-only interposition for gphoto durability ordering; virtual USB only.
#include <gphoto2/gphoto2.h>
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
static int captured;
static int config_get(Camera *c, const char *name, CameraWidget **widget, GPContext *ctx) {
  if (strcmp(name, "capturetarget")) return gp_camera_get_single_config(c, name, widget, ctx);
  int r = gp_widget_new(GP_WIDGET_RADIO, "capturetarget", widget);
  if (r >= GP_OK) r = gp_widget_add_choice(*widget, "Internal RAM");
  if (r >= GP_OK) r = gp_widget_set_value(*widget, "Internal RAM");
  return r;
}
static int config_set(Camera *c, const char *name, CameraWidget *widget, GPContext *ctx) {
  return strcmp(name, "capturetarget") ? gp_camera_set_single_config(c, name, widget, ctx) : GP_OK;
}
static int capture(Camera *c, CameraCaptureType type, CameraFilePath *file, GPContext *ctx) {
  fprintf(stderr, "FIXTURE_CAPTURE\n"); int r = gp_camera_capture(c, type, file, ctx); if (r >= GP_OK) captured = 1; return r;
}
static int sync_file(int fd) {
  char path[4096]; const char *mode = getenv("BOOTH_SYNC_FIXTURE"), *work = getenv("BOOTH_SYNC_WORK");
  if (captured && fcntl(fd, F_GETPATH, path) == 0) {
    if (strstr(path, "/gphoto-1.jpg")) { fprintf(stderr, "FIXTURE_FILE_SYNC\n"); if (!strcmp(mode, "filefail")) { errno = EIO; return -1; } }
    else if (!strcmp(path, work)) { fprintf(stderr, "FIXTURE_DIR_SYNC\n"); if (!strcmp(mode, "dirfail")) { errno = EIO; return -1; } }
  }
  return fsync(fd);
}
static int delete_file(Camera *c, const char *folder, const char *name, GPContext *ctx) {
  (void)c; (void)folder; (void)name; (void)ctx; fprintf(stderr, "FIXTURE_CAMERA_DELETE\n"); return GP_OK;
}
__attribute__((used)) static struct { const void *replacement; const void *original; } interpose[] __attribute__((section("__DATA,__interpose"))) = {
  {(const void*)config_get,(const void*)gp_camera_get_single_config}, {(const void*)config_set,(const void*)gp_camera_set_single_config},
  {(const void*)capture,(const void*)gp_camera_capture}, {(const void*)sync_file,(const void*)fsync}, {(const void*)delete_file,(const void*)gp_camera_file_delete}
};

// Private protocol between the pinned PTP2 build and the helper; other drivers remain untrusted.
#pragma once
#define BOOTH_PTP_EVENT_VERSION 0x42505431
#define BOOTH_PTP_SAFE_PROPERTY_EVENT 0x4250

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static inline void booth_trace_eos(unsigned int event, int has_property, unsigned int property) {
  static unsigned int emitted;
  const char *enabled = getenv("BOOTH_GPHOTO_EVENT_TRACE");
  if (!enabled || strcmp(enabled, "1") || emitted >= 64) return;
  ++emitted;
  if (has_property) fprintf(stderr, "camera eos event: code=0x%04x property=0x%04x\n", event, property);
  else fprintf(stderr, "camera eos event: code=0x%04x\n", event);
}

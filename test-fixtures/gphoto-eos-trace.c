#include "../camera-helper/ptp-events.h"
int main(void) {
  for (unsigned int i = 0; i < 70; ++i) booth_trace_eos(0xc189, i % 2, 0xd111);
  return 0;
}

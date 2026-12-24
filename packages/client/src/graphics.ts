// Which renderers draw on the processor rather than on a graphics card, by
// name: the desktop app asks Chromium's GPU report, the window its own WebGL.

const SOFTWARE =
  /\b(swiftshader|llvmpipe|lavapipe|software|microsoft basic render driver|warp|vmware|virtualbox|parallels|virgl|gdi generic)\b/i;

/** Whether `name`, a renderer's own, is a software or a virtual machine's one, too slow for a moving sky or for blur. */
export const isSoftwareRenderer = (name: string): boolean => SOFTWARE.test(name);

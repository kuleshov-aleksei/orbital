# The Orbital

A voice chat app for small groups.

## Language

### Voice

**Noise suppression**:
Removing background sounds (typing, fans, traffic) from a user's own microphone before others hear it.
_Avoid_: Noise cancellation, denoising

**Noise suppression algorithm**:
The method a user picked for **noise suppression**, for example RNNoise or DeepFilterNet3.
_Avoid_: Engine, model, filter

**Fallback algorithm**:
The **noise suppression algorithm** used for the rest of one call when the picked one can't run on the device. It never replaces the user's choice.
_Avoid_: Default algorithm

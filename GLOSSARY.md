# The Orbital

A voice chat app for small groups.

## Language

### Voice

**Call**:
The time from the first member joining a voice room until the last one leaves. Bots count as members.

**Call member**:
A person or bot in a **call**.
_Avoid_: Participant, room user

**Removal**:
A **call member**'s place in a **call** ended by someone else: a kick, a lost permission, a deleted room or account.
_Avoid_: Disconnect

**Dropout**:
A **call member** the server lost contact with. Not a **removal**: they rejoin when their connection returns.
_Avoid_: Timeout, disconnect

**Noise suppression**:
Removing background sounds (typing, fans, traffic) from a user's own microphone before others hear it.
_Avoid_: Noise cancellation, denoising

**Noise suppression algorithm**:
The method a user picked for **noise suppression**, for example RNNoise or DeepFilterNet3.
_Avoid_: Engine, model, filter

**Fallback algorithm**:
The **noise suppression algorithm** used for the rest of one call when the picked one can't run on the device. It never replaces the user's choice.
_Avoid_: Default algorithm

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

### Chat

**Message action**:
Something an **actor** does that creates, changes or removes a message, for example sending, editing or reacting.
_Avoid_: Operation, command

**Actor**:
The person, bot or **webhook** performing a **message action**.
_Avoid_: Sender (only who wrote the message), client

**Webhook**:
A secret address that lets an outside service post into one text channel. Not a user and not a bot.
_Avoid_: Integration, hook

### Administration

**Instance**:
One running Orbital installation, run by the **superadmin**.
_Avoid_: Server, deployment

**Server**:
A community with its own members, rooms and roles. An **instance** has exactly one today.
_Avoid_: Guild, workspace

**Superadmin**:
The service identity that runs an **instance**, held by whoever has the superadmin key. Not a user, and never in a room.
_Avoid_: Owner, super admin account, root

**Administrator**:
The permission that grants every other permission and opens every room except direct messages.
_Avoid_: Admin

**Moderator**:
The default role for people who look after a **server**. It does not hold **Administrator**.
_Avoid_: Admin, manager

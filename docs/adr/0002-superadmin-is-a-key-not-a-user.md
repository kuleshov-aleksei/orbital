# The superadmin is a key, not a user

The first account to sign in used to become the owner: it skipped every permission check, saw every
room except direct messages, and ran both the installation and the community. We replaced it with a
service identity: whoever holds the superadmin key runs the instance through `/superadmin`, and every
account is an ordinary user under roles and permissions. The key opens no room, and no permission
(Administrator included) opens the console.

This also prepares for several servers in one instance: running the instance and running a server are
now separate, and only the second is done by members.

## Considered Options

- **Keep the first account as owner, with fewer rights**: rejected. An everyday account would still
  carry instance-wide power, and "first to sign in" says nothing about who runs the machine.
- **List admin accounts in the environment**: rejected. It still ties the instance to accounts that
  can be stolen, deleted or locked out, and mixes the two scopes again.
- **An admin account with a password**: rejected. It needs login, reset and session handling for one
  user; a random key needs none.

## Consequences

- The generated key is logged once and only its hash is stored. A lost key can't be read back; set
  `SUPERADMIN_KEY` instead.
- Actions made with the key can't be traced to a person. Anyone who has it is the superadmin.
- A fresh server has nobody who may manage roles until the superadmin appoints someone.

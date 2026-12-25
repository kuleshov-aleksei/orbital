// Package servicetest has helpers for tests that need a PermissionService.
package servicetest

import (
	"testing"

	"github.com/kuleshov-aleksei/orbital/internal/permissions"
	"github.com/kuleshov-aleksei/orbital/internal/service"
)

// Superadmin manages any role and holds no permission in rooms.
var Superadmin = service.Subject{IsSuperadmin: true}

// GrantAdministrator gives a user (known to ps's lookup) a role with every
// permission, ranked above the roles tests create.
func GrantAdministrator(t testing.TB, ps *service.PermissionService, userID string) service.Subject {
	t.Helper()
	name, perms := "Administrators", uint64(permissions.Administrator)
	role, err := ps.CreateRole(Superadmin, service.RoleInput{Name: &name, Permissions: &perms})
	if err != nil {
		t.Fatal(err)
	}
	if err := ps.ReorderRoles(Superadmin, map[string]int{role.ID: 1 << 20}); err != nil {
		t.Fatal(err)
	}
	if _, err := ps.SetUserRoles(Superadmin, userID, []string{role.ID}); err != nil {
		t.Fatal(err)
	}
	return service.Subject{UserID: userID}
}

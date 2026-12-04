import { AbilityBuilder, createMongoAbility } from '@casl/ability';
import { grants } from './permissions.js';

export function buildAbility(auth) {
  const { can, build } = new AbilityBuilder(createMongoAbility);
  if (auth.user.userType === 'admin') can('manage', 'all');
  for (const [module, actions] of Object.entries(auth.role.permissions ?? {})) {
    for (const action of actions) {
      if (grants(auth.role, module, action)) can(action, module);
    }
  }
  return build();
}

export function can(user, module, action) {
  return user.permissions[module]?.includes(action) ?? false;
}

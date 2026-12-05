function redactSensitiveText(value) {
  return String(value ?? '').replace(
    /\b(mongodb(?:\+srv)?:\/\/)[^/\s]*@(?=[^/\s]+(?:\/|$))/gi,
    '$1***:***@',
  );
}

module.exports = redactSensitiveText;

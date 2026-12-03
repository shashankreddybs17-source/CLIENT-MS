export function audit(
  db,
  request,
  {
    actorId,
    action,
    module,
    recordId,
    clientId,
    projectId,
    details,
    outcome = 'success',
  },
) {
  return db.collection('auditLogs').insertOne({
    actorId: actorId ?? request.auth?.user._id ?? null,
    action,
    module,
    recordId: recordId ?? null,
    clientId: clientId ?? null,
    projectId: projectId ?? null,
    outcome,
    ...(details && { details }),
    ip: request.ip ?? null,
    createdAt: new Date(),
  });  
}
 

const requestLogger = (req, res, next) => {
  const start = Date.now()

  res.on("finish", () => {
    const duration = Date.now() - start
    // Log req.path only (never req.originalUrl) so query strings cannot leak tokens or secrets
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.path} - ${res.statusCode} (${duration}ms)`)
  })

  next()
}

module.exports = requestLogger

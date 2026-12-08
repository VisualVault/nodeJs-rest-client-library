
var logger = require('./log');

var message = "Web site starting";
logger.info(message);

//If using a Virtual Directory name, set routeAlias
//For example, https://myserver:3000/vvnodeserver
//If virtual directory is not present in the URL it will be ignored
var routeAlias = 'vvnodeserver';

var express = require('express'),
    helmet = require('helmet'),
    scriptController = require('./routes/scripts'),
    scheduleController = require('./routes/scheduledscripts'),
    testScheduledScriptsController = require('./routes/testScheduledScripts'),
    healthController = require('./routes/health'),
    http = require('http'),
    https = require('https'),
    fs = require('fs'),
    path = require('path'),
    bodyParser = require('body-parser'),
    multer = require('multer'),
    favicon = require('serve-favicon'),
    expressErrorHandler = require('express-error-handler'),
    microservicesBaseUrl = require('./compat/microservicesBaseUrl');

var app = express();
// Customer scripts answer through Express's response and can return any content. CSP and frame
// blocking would restrict HTML they return, and same-origin CORP would stop other sites embedding it.
app.use(helmet({
    contentSecurityPolicy: false,
    xFrameOptions: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' }
}));

// The scripts and scheduledscripts routes write each posted script into files/ before they run it,
// and fail the run when the folder does not exist.
fs.mkdirSync(path.join(__dirname, 'files'), { recursive: true });

var upload=multer();


app.set('port', process.env.PORT || 3000);
app.set('httpsPort', process.env.PORT || 3001);
microservicesBaseUrl.configure(process.env.STUDIOAPI_MICROSERVICES_URL, logger);
app.set('views', __dirname + '/views');
app.set('view engine', 'ejs');
app.use(allowCors);
app.use(favicon(path.join(__dirname, 'public', 'favicon.ico')));
//app.use(bodyParser.json());
app.use(bodyParser.json({limit: '5mb'}));
app.use(express.static(path.join(__dirname, 'public')));
app.use(errorHandler);


//express error handler
function errorHandler(err, req, res, next) {

    //if http headers sent do not attempt to send a response
    //next(err) will pass the error to default express error handler
    if (res.headersSent) {
        return next(err);
    }

    logger.error(err.stack);
    res.status(500);
    res.render('error', { error: err });
}

// Add CORS headers
function allowCors(req, res, next) {

    // Website you wish to allow to connect
    res.setHeader('Access-Control-Allow-Origin', '*');

    // Request methods you wish to allow
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, PATCH, DELETE');

    // Request headers you wish to allow
    res.setHeader('Access-Control-Allow-Headers', 'X-Requested-With,content-type');

    // Set to true if you need the website to include cookies in the requests sent
    // to the API (e.g. in case you use sessions)
    res.setHeader('Access-Control-Allow-Credentials', true);

    if (req.method === "OPTIONS") {
        res.header('Access-Control-Allow-Origin', req.headers.origin);
        console.log("OPTIONS Requested");
    } else {
        res.header('Access-Control-Allow-Origin', '*');
    }

    // Pass to next layer of middleware
    next();
}


//HTTP GET: /
app.get('/' + routeAlias, scriptController.testsite);
app.get('/node/' + routeAlias, scriptController.testsite);
app.get('/', scriptController.testsite);
app.get('/node/', scriptController.testsite);

//HTTP GET: /hc
app.get('/' + routeAlias + '/hc', healthController.check);
app.get('/node/' + routeAlias + '/hc', healthController.check);
app.get('/hc', healthController.check);
app.get('/node/hc', healthController.check);

//HTTP GET: /app.js
app.get('/' + routeAlias + '/app.js', scriptController.testsite);
app.get('/node/' + routeAlias + '/app.js', scriptController.testsite);
app.get('/app.js', scriptController.testsite);
app.get('/node/app.js', scriptController.testsite);

//HTTP POST: /scripts
//HTTP POST: /node/scripts
app.post('/' + routeAlias + '/scripts', scriptController.scripts);
app.post('/node/' + routeAlias + '/scripts', scriptController.scripts);
app.post('/scripts', scriptController.scripts);
app.post('/node/scripts', scriptController.scripts);

//HTTP GET: /scripts
//HTTP GET: /node/scripts
app.get('/' + routeAlias + '/scripts', scriptController.scripts);
app.get('/node/' + routeAlias + '/scripts', scriptController.scripts);
app.get('/scripts', scriptController.scripts);
app.get('/node/scripts', scriptController.scripts);

//HTTP POST: /scheduledscripts
//HTTP POST: /node/scheduledscripts
app.post('/' + routeAlias + '/scheduledscripts',upload.array(),scheduleController.processRequest);
app.post('/node/' + routeAlias + '/scheduledscripts',upload.array(),scheduleController.processRequest);
app.post('/scheduledscripts',upload.array(),scheduleController.processRequest);
app.post('/node/scheduledscripts',upload.array(),scheduleController.processRequest);

//HTTP GET: /testscripts/scheduled/:name
//HTTP GET: /node/testscripts/scheduled/:name
app.get('/' + routeAlias + '/testscripts/scheduled/:name', testScheduledScriptsController.processRequest);
app.get('/node/' + routeAlias + '/testscripts/scheduled/:name', testScheduledScriptsController.processRequest);
app.get('/testscripts/scheduled/:name', testScheduledScriptsController.processRequest);
app.get('/node/testscripts/scheduled/:name', testScheduledScriptsController.processRequest);

// The stack of an error and of each error in its cause chain. Node's fetch throws only "TypeError: fetch failed",
// with a stack inside Node; the reason (ECONNREFUSED, ENOTFOUND, a certificate error) is in err.cause.
function describeError(err) {
    var text = err && err.stack ? err.stack : String(err);
    var seen = [err];
    var cause = err && err.cause;

    while (cause !== undefined && cause !== null && seen.indexOf(cause) === -1 && seen.length < 10) {
        seen.push(cause);
        text += '\nCaused by: ' + (cause.stack ? cause.stack : String(cause));
        if (cause.code) {
            text += ' (code: ' + cause.code + ')';
        }
        cause = cause.cause;
    }

    return text;
}

//Start listening on configured port
var server = http.createServer(app).listen(app.get('port'), function () {
    // The bound port, which differs from the configured one when PORT is 0.
    var port = server.address().port;

    logger.info("Express server listening on port " + port);
    console.log("Express server listening on port " + port);

    // Customer scripts can throw from their own callbacks or leave a promise rejection unhandled; Node
    // reports both through this event. Logging instead of exiting keeps the other runs on this server
    // alive. If the failed run has not responded yet, its request gets no response. Registered once
    // listening, so a startup failure still ends the process with an error code.
    process.on('uncaughtException', function (err) {
        logger.error('Uncaught error from a running script. The server keeps running. ' + describeError(err));
    });
});

// keepAliveTimeout must be longer than the idle timeout of the load balancer in front of the server
// (60 seconds by default on AWS), or the load balancer can send a request on a connection the server just closed (a 502).
server.keepAliveTimeout = Number(process.env.KEEP_ALIVE_TIMEOUT_MS) || 65 * 1000;

// How long shutDown waits for runs in progress; SHUTDOWN_TIMEOUT_MS overrides the 25-minute default.
// A run can outlast the 20-minute access token because runRequest.js refreshes the run-as login.
// The pod's terminationGracePeriodSeconds must be at least this long, or Kubernetes kills the process
// before the runs in progress finish.
var shutdownTimeoutMs = Number(process.env.SHUTDOWN_TIMEOUT_MS) || 25 * 60 * 1000;

function shutDown(signal) {
    logger.info(signal + " received. Waiting for runs in progress to finish, at most " + shutdownTimeoutMs + " ms.");

    server.close(function () {
        logger.info("All runs finished. The server is stopping.");
        process.exit(0);
    });
    server.closeIdleConnections();

    // Closes each keep-alive connection within a second of its run answering: server.close() waits for
    // open connections, and closeIdleConnections() closes only those idle at the moment it is called.
    setInterval(function () {
        server.closeIdleConnections();
    }, 1000).unref();

    setTimeout(function () {
        logger.error("Runs still in progress after " + shutdownTimeoutMs + " ms. The server is stopping.");
        process.exit(1);
    }, shutdownTimeoutMs).unref();
}

process.once('SIGTERM', shutDown);
process.once('SIGINT', shutDown);

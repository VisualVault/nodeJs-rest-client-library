var winston = require('winston');

var os = require("os");
var infoLogStreamName = 'nodejs-' + os.hostname().toLowerCase() + '-info';
var errorLogStreamName = 'nodejs-' + os.hostname().toLowerCase() + '-error';

const tsFormat = () => (new Date()).toUTCString();

var transports = [new (winston.transports.Console)({ timestamp: tsFormat })];

// LOG_TO_FILE=false logs to the console only, for containers whose log collector reads stdout.
if (process.env.LOG_TO_FILE !== 'false') {
    transports.push(new (winston.transports.File)({ timestamp: tsFormat, filename: infoLogStreamName + '.log' }));
}

var logger = new (winston.Logger)({
    transports: transports
});


module.exports = logger;




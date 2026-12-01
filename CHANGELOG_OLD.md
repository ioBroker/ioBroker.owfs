# Older changes
## 0.7.0 (2022-04-25)
* IMPORTANT: Requires now at least js-controller 2.0
* (boellner) ignore 85 degree error value for file system too
* (Apollon77) Add sentry for crash reporting

## 0.6.4 (2020-01-26)
* (CC1337) Added option to not log 85°C readings. They appear if a DS18B20 has a power failure and returns this initial register value.

## 0.6.3 (2020-01-23)
* (INgo Rah) Added the alarm state handling

## 0.6.2 (2019-10-29)
* (RustyThePropellerHead) Improved data integrity when reading from local OWFS via a file system

## 0.6.1 (2018-07-11)
* (bluefox) compact mode supported
* (lvogt) Added data points counter.A/.B/.ALL from DS2423 to config page
* (lvogt) Added option to not log faulty readouts

## 0.5.0 (2018-03-16)
* (bluefox) Ready for Admin3

## 0.4.1 (2017-05-29)
* (ausHaus) fix translations

## 0.4.0 (2017-02-26)
* (bluefox) support iButtons

## 0.3.4 (2016-08-28)
* (bluefox) filter out service entries by list

## 0.3.3 (2016-08-25)
* (bluefox) custom poll interval for every sensor

## 0.3.2 (2016-08-24)
* (bluefox) support of local OWFS via a file system

## 0.2.2 (2016-07-29)
* (bluefox) add new data points: pressure, volts, ...

## 0.2.1 (2016-07-28)
* (bluefox) fixes of writing

## 0.2.0 (2016-07-27)
* (bluefox) discover sensors
* (bluefox) used another npm library to fix writing

## 0.1.1 (2016-07-25)
* (bluefox) check configuration

## 0.1.0 (2016-07-08)
* (bluefox) remove rooms
* (bluefox) fix creation of states
* (bluefox) convert states to numbers
* (bluefox) support of quality codes

## 0.0.1 (2014-11-02)
* (bluefox) support of server (actual no authentication)

[Older changelogs can be found there](CHANGELOG_OLD.md)

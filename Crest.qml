import QtQuick

// A club or league crest. The service downloads and checks it first, so the
// shell only ever opens a small local PNG.
Image {
  property var service: null
  property string url: ""

  readonly property string wanted: service ? url : ""
  onWantedChanged: if (wanted) service.wantCrest(wanted)

  source: wanted ? service.crestFile(wanted) : ""
  sourceSize.width: 64
  sourceSize.height: 64
  fillMode: Image.PreserveAspectFit
  asynchronous: true
}

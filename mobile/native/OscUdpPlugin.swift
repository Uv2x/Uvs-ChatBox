//  OscUdpPlugin.swift
//
//  Minimal send-only UDP plugin for the OSC chatbox. After `npx cap add ios`,
//  add this file to the App target in Xcode, together with the other files in
//  this folder: MainViewController.swift registers it (see README.md).
//
//  JS side: registerPlugin<OscUdpPlugin>('OscUdp') in src/osc.ts.

import Foundation
import Capacitor
import Network

@objc(OscUdpPlugin)
public class OscUdpPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OscUdpPlugin"
    public let jsName = "OscUdp"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "send", returnType: CAPPluginReturnPromise)
    ]

    private let queue = DispatchQueue(label: "com.uvschatbox.osc.udp")

    @objc func send(_ call: CAPPluginCall) {
        guard let host = call.getString("host"),
              let portInt = call.getInt("port"),
              let b64 = call.getString("dataBase64"),
              let data = Data(base64Encoded: b64),
              let port = NWEndpoint.Port(rawValue: UInt16(truncatingIfNeeded: portInt))
        else {
            call.reject("bad args (host/port/dataBase64)")
            return
        }

        let conn = NWConnection(host: NWEndpoint.Host(host), port: port, using: .udp)
        // Everything below runs on `queue`, so `done` needs no lock.
        var done = false
        func finish(_ error: String?) {
            if done { return }
            done = true
            conn.stateUpdateHandler = nil
            conn.cancel()
            if let error = error { call.reject(error) } else { call.resolve() }
        }
        // Without Wi-Fi or the local network permission a connection waits
        // forever and never fails.
        queue.asyncAfter(deadline: .now() + 4) {
            finish("no connection. Check the Wi-Fi, and allow this app under Settings > Privacy & Security > Local Network")
        }
        conn.stateUpdateHandler = { state in
            switch state {
            case .ready:
                conn.send(content: data, completion: .contentProcessed { err in
                    finish(err.map { "send failed: \($0)" })
                })
            case .failed(let err):
                finish("connection failed: \(err)")
            default:
                break
            }
        }
        conn.start(queue: queue)
    }
}

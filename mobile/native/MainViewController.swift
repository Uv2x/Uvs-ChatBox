//  MainViewController.swift
//
//  Tells Capacitor about this app's own plugins. Capacitor only finds plugins
//  that come from npm packages by itself; without this file nothing is ever
//  sent. See README.md: the storyboard has to use this class.

import UIKit
import Capacitor

class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(OscUdpPlugin())
        bridge?.registerPluginInstance(SecureStorePlugin())
    }
}
